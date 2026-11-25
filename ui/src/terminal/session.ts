import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";

import { InputQueue } from "./inputQueue";
import {
  findTerminalMatches,
  selectTerminalMatch,
  type SearchTerminal,
  type TerminalSearchOptions,
  type TerminalSearchResult,
} from "./search";
import { hasPasteControlCharacters, isMultilinePaste, parseOsc52Request, pastedLineCount, stripPasteBrackets } from "./security";
import { findPlainLinks, type TerminalLink } from "./links";
import type { TerminalTheme } from "./contracts";
import type { TerminalThemeDefinition } from "../themes/contracts";
import { subscribeTerminalInput } from "../panes/xtermInput";
import { isMacOS, macTerminalSequence, primaryModifier } from "../window/platform";

export type Disposable = { dispose: () => void };

type LinkCallbacks = {
  activate: (event: MouseEvent, text: string) => void;
  hover?: (event: MouseEvent, text: string) => void;
  leave?: (event: MouseEvent, text: string) => void;
};
type ActivatableLink = TerminalLink & LinkCallbacks;

/**
 * Links open with Ctrl+click, or ⌘+click on macOS, as in other terminals: a
 * plain click may only focus the pane or belong to a program reading the
 * mouse. While the pointer rests on a link, `host` shows how to open it.
 */
function linkCallbacks(open: (text: string) => void, hint: (() => string) | undefined, host: () => HTMLElement | undefined): LinkCallbacks {
  return {
    activate: (event, text) => { if (primaryModifier(event)) open(text); },
    hover: () => { const text = hint?.(); if (text) host()?.setAttribute("title", text); },
    leave: () => host()?.removeAttribute("title"),
  };
}
export type TerminalLinkProvider = {
  provideLinks: (row: number, callback: (links: ActivatableLink[] | undefined) => void) => void;
};

/** Lines kept above the viewport; xterm's own default of 1000 loses a build log or a long `journalctl`. */
export const SCROLLBACK_LINES = 10_000;

export interface TerminalLike {
  open: (container: HTMLElement) => void;
  loadAddon: (addon: unknown) => void;
  write: (data: Uint8Array, callback?: () => void) => void;
  onData: (listener: (data: string) => void) => Disposable;
  onBinary?: (listener: (data: string) => void) => Disposable;
  onResize: (listener: (size: { cols: number; rows: number }) => void) => Disposable;
  resize: (cols: number, rows: number) => void;
  focus: () => void;
  dispose: () => void;
  unicode?: { activeVersion: string };
  buffer?: {
    active?: {
      length: number;
      getLine: (row: number) => {
        length: number;
        isWrapped?: boolean;
        getCell: (column: number) => { getWidth: () => number; getChars: () => string } | undefined;
      } | undefined;
    };
  };
  registerLinkProvider?: (provider: TerminalLinkProvider) => Disposable;
  clearSelection?: () => void;
  getSelection?: () => string;
  onSelectionChange?: (listener: () => void) => Disposable;
  modes?: { mouseTrackingMode: string };
  scrollToLine?: (line: number) => void;
  select?: (column: number, row: number, length: number) => void;
  textarea?: HTMLTextAreaElement;
  paste?: (text: string) => void;
  clear?: () => void;
  attachCustomKeyEventHandler?: (handler: (event: KeyboardEvent) => boolean) => void;
  parser?: { registerOscHandler: (identifier: number, callback: (data: string) => boolean | Promise<boolean>) => Disposable };
  options?: { theme?: Record<string, string>; fontFamily?: string; fontSize?: number };
}

/** xterm 5.4 dispatches SGR reports synchronously through onData with the
 * user flag set. Keep their provenance at the mouse service boundary. */
function watchMouseReports(terminal: TerminalLike): (Disposable & { readonly active: boolean }) | undefined {
  const core = "_core" in terminal ? terminal._core : undefined;
  const mouse = typeof core === "object" && core !== null && "coreMouseService" in core ? core.coreMouseService : undefined;
  if (typeof mouse !== "object" || mouse === null || !("triggerMouseEvent" in mouse) || typeof mouse.triggerMouseEvent !== "function") return;

  const original = mouse.triggerMouseEvent as (event: unknown) => boolean;
  let depth = 0;
  const trigger = function (this: typeof mouse, event: unknown): boolean {
    depth += 1;
    try { return original.call(this, event); }
    finally { depth -= 1; }
  };
  try { mouse.triggerMouseEvent = trigger; }
  catch { return; }
  return {
    get active() { return depth > 0; },
    dispose() { if (mouse.triggerMouseEvent === trigger) mouse.triggerMouseEvent = original; },
  };
}

export type RendererAddon = { dispose: () => void; onContextLoss?: (callback: () => void) => Disposable };
export type RendererFactory = (terminal: TerminalLike) => RendererAddon;
export type FitAddonLike = { fit: () => void };

export type TerminalFont = { family: string | null; size: number };

export type TerminalSessionOptions = {
  theme?: TerminalTheme;
  themes?: readonly TerminalThemeDefinition[];
  /** A null family keeps the platform's default font stack. */
  font?: TerminalFont;
  terminal?: TerminalLike;
  rendererFactory?: RendererFactory;
  fitAddonFactory?: (terminal: TerminalLike) => FitAddonLike;
  inputQueue?: InputQueue;
  sendInput?: (data: Uint8Array) => void | Promise<void>;
  /** Protocol replies and mouse reports bypass user confirmation and remain scoped to this
   * terminal. The receiver owns their bounded destination FIFO. */
  sendProtocolInput?: (data: Uint8Array) => void | Promise<void>;
  ackOutput?: (bytes: number) => void;
  onResize?: (cols: number, rows: number) => void;
  onInputError?: (error: unknown) => void;
  onInputOverflow?: (droppedBytes: number) => void;
  onParsedOutput?: (bytes: Uint8Array) => void;
  confirmMultilinePaste?: (lineCount: number) => boolean | Promise<boolean>;
  /** Asked instead of the line count when the text holds control characters. */
  confirmControlPaste?: () => boolean | Promise<boolean>;
  copyOnSelect?: () => boolean;
  readClipboard?: () => Promise<string>;
  writeSelectionClipboard?: (text: string) => Promise<void>;
  onSelectionCopyFailed?: () => void;
  /** `hiddenTarget` marks an OSC 8 hyperlink, whose address is not the text on screen. */
  onActivateLink?: (uri: string, hiddenTarget: boolean) => void;
  /** Shown while the pointer rests on a link. */
  linkHint?: () => string;
  confirmOsc52Write?: (characterCount: number) => boolean | Promise<boolean>;
  writeOsc52Clipboard?: (text: string) => Promise<void>;
  onOsc52ReadBlocked?: () => void;
  onOsc52WriteFailed?: () => void;
  onRemoteCwd?: (uri: string) => void;
};

export type TerminalSession = {
  write: (data: Uint8Array) => void;
  writeLocal: (data: Uint8Array) => void;
  setVisible: (visible: boolean) => void;
  setTheme: (theme: TerminalTheme, themes?: readonly TerminalThemeDefinition[]) => void;
  setFont: (font: TerminalFont) => void;
  hasSelection: () => boolean;
  mouseReporting: () => boolean;
  copySelection: () => Promise<void>;
  pasteFromClipboard: () => Promise<void>;
  clearScreen: () => void;
  focus: () => void;
  flushInput: () => Uint8Array[];
  stopInput: () => void;
  resumeInput: () => void;
  settleOutput: () => Promise<void>;
  search: (query: string, options: TerminalSearchOptions, direction: 1 | -1, currentIndex: number) => TerminalSearchResult;
  clearSearch: () => void;
  dispose: () => void;
  get rendererMounted(): boolean;
  get disposed(): boolean;
};

const ansiNames = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;

export function terminalPalette(theme: TerminalTheme, themes: readonly TerminalThemeDefinition[] = []): Record<string, string> {
  const imported = themes.find(({ id }) => id === theme);
  if (imported) return {
    background: imported.background,
    foreground: imported.foreground,
    cursor: imported.cursor,
    cursorAccent: imported.background,
    selectionBackground: imported.selectionBackground,
    ...Object.fromEntries(ansiNames.map((name, index) => [name, imported.ansi[index]])),
  };
  return theme === "light" ? {
    background: "#f7f8fa",
    foreground: "#24292f",
    cursor: "#24292f",
    cursorAccent: "#f7f8fa",
    selectionBackground: "#b6d7ff",
    black: "#24292f",
    red: "#cf222e",
    green: "#116329",
    yellow: "#4d2d00",
    blue: "#0969da",
    magenta: "#8250df",
    cyan: "#1b7c83",
    white: "#6e7781",
    brightBlack: "#57606a",
    brightRed: "#a40e26",
    brightGreen: "#1a7f37",
    brightYellow: "#633c01",
    brightBlue: "#218bff",
    brightMagenta: "#a475f9",
    brightCyan: "#3192aa",
    brightWhite: "#8c959f",
  } : {
    background: "#16171a",
    foreground: "#e4e0d7",
    cursor: "#d9a441",
    cursorAccent: "#16171a",
    selectionBackground: "#4a3f28",
    black: "#2b2e33",
    red: "#ff7b72",
    green: "#7ee787",
    yellow: "#d29922",
    blue: "#79c0ff",
    magenta: "#d2a8ff",
    cyan: "#a5d6ff",
    white: "#cdc9c0",
    brightBlack: "#6e7681",
    brightRed: "#ffa198",
    brightGreen: "#56d364",
    brightYellow: "#e3b341",
    brightBlue: "#a5d6ff",
    brightMagenta: "#a475f9",
    brightCyan: "#a5d6ff",
    brightWhite: "#f4f1ea",
  };
}

/** WKWebView answers asynchronously from an in-app dialog; other platforms return at once. */
function whenConfirmed(answer: boolean | Promise<boolean> | undefined, run: () => void): void {
  if (answer instanceof Promise) void answer.then((accepted) => { if (accepted) run(); }, () => undefined);
  else if (answer) run();
}

export const DEFAULT_FONT_SIZE = 15;

export function defaultFontFamily(): string {
  return isMacOS()
    ? 'Menlo, "PingFang SC", "Apple Color Emoji", monospace'
    : '"Cascadia Mono", "Microsoft YaHei UI", Consolas, monospace';
}

function defaultTerminal({ theme = "graphite", themes, font, onActivateLink, linkHint }: TerminalSessionOptions): TerminalLike {
  const terminal: Terminal = new Terminal({
    fontFamily: font?.family ?? defaultFontFamily(),
    fontSize: font?.size ?? DEFAULT_FONT_SIZE,
    allowTransparency: false,
    allowProposedApi: true,
    scrollback: SCROLLBACK_LINES,
    // Readline and Emacs chords need Meta; Option+click still positions the cursor.
    macOptionIsMeta: true,
    macOptionClickForcesSelection: true,
    theme: terminalPalette(theme, themes),
    linkHandler: onActivateLink
      ? linkCallbacks((uri) => onActivateLink(uri, true), linkHint, () => terminal.element)
      : undefined,
  });
  return terminal as unknown as TerminalLike;
}

function defaultRendererFactory(terminal: TerminalLike): RendererAddon {
  const addon = new WebglAddon();
  try { (terminal as unknown as Terminal).loadAddon(addon); }
  catch (error) { addon.dispose(); throw error; }
  return addon;
}

/** Owns xterm listeners and renderer resources for one visible terminal. */
export function createTerminalSession(
  container: HTMLElement,
  visible: boolean,
  options: TerminalSessionOptions = {},
): TerminalSession {
  const terminal = options.terminal ?? defaultTerminal(options);
  const fit = options.fitAddonFactory?.(terminal) ?? (() => {
    const addon = new FitAddon();
    terminal.loadAddon(addon);
    return addon;
  })();
  const unicode = new Unicode11Addon();
  // FitAddon sizes the grid from the parent's computed size and subtracts only
  // the .xterm element's own padding. A bare mount keeps the caller's padding
  // and borders out of that measurement so the last row is never clipped.
  const mount = container.ownerDocument.createElement("div");
  mount.style.width = "100%";
  mount.style.height = "100%";
  container.appendChild(mount);
  terminal.open(mount);
  terminal.loadAddon(unicode);
  if (terminal.unicode) {
    terminal.unicode.activeVersion = "11";
  }

  const queue = options.inputQueue ?? new InputQueue();
  const sendInput = options.sendInput;
  let renderer: RendererAddon | undefined;
  let contextLoss: Disposable | undefined;
  let isDisposed = false;
  let isVisible = visible;
  let sendingInput = false;

  const fitTerminal = (): void => {
    // A collapsed pane or minimized window measures 0. Fitting then would
    // shrink the grid to FitAddon's 2x1 minimum and resize the remote
    // terminal, which rewraps its output. The resize observer fits again
    // once the container has a size.
    if (isDisposed || !isVisible || container.clientWidth === 0 || container.clientHeight === 0) return;
    try {
      fit.fit();
    } catch {
      // The container may not have measurable dimensions during initial mount.
    }
  };

  let inputEpoch = 0;
  const pumpInput = async (): Promise<void> => {
    if (isDisposed || sendingInput || !sendInput) {
      return;
    }
    sendingInput = true;
    const epoch = inputEpoch;
    try {
      while (!isDisposed && epoch === inputEpoch) {
        const next = queue.peek();
        if (!next) {
          break;
        }
        try {
          await sendInput(next);
          if (epoch !== inputEpoch) break;
          queue.dequeue();
        } catch (error) {
          if (epoch !== inputEpoch) break;
          // The backend may have consumed part of a failed write. Replaying
          // either that request or later queued keystrokes is unsafe.
          queue.close();
          options.onInputError?.(error);
          break;
        }
      }
    } finally {
      if (epoch === inputEpoch) sendingInput = false;
    }
  };

  const resizeObserver = typeof ResizeObserver === "undefined"
    ? undefined
    : new ResizeObserver(fitTerminal);
  resizeObserver?.observe(container);

  const enqueueInput = (bytes: Uint8Array): void => {
    const result = queue.enqueue(bytes);
    if (result.accepted) void pumpInput();
    else options.onInputOverflow?.(result.droppedBytes);
  };
  const sendProtocolInput = (bytes: Uint8Array): void => {
    if (!options.sendProtocolInput) {
      enqueueInput(bytes);
      return;
    }
    const failed = (error: unknown): void => {
      if (isDisposed || queue.isClosed) return;
      queue.close();
      options.onInputError?.(error);
    };
    try { void Promise.resolve(options.sendProtocolInput(bytes)).catch(failed); }
    catch (error) { failed(error); }
  };
  const mouseReporting = (): boolean => (terminal.modes?.mouseTrackingMode ?? "none") !== "none";
  const mouseReports = watchMouseReports(terminal);
  const dataDisposable = subscribeTerminalInput(terminal, (data, origin) => {
    if (isDisposed || queue.isClosed) {
      return;
    }
    const mouseReport = mouseReports?.active ?? false;
    if (mouseReport && !isVisible) return;
    if (options.sendProtocolInput && !mouseReport
      && (origin === "unknown" || (origin === "user" && !mouseReports && mouseReporting()))) {
      // Managed panes cannot safely route unclassified input after an xterm
      // API change. Stop instead of guessing a broadcast or local destination.
      queue.close();
      options.onInputError?.({ code: "terminal_input_origin_unknown" });
      return;
    }
    const bytes = new TextEncoder().encode(data);
    if (mouseReport || origin === "protocol") sendProtocolInput(bytes);
    else enqueueInput(bytes);
  });
  if (isMacOS()) terminal.attachCustomKeyEventHandler?.((event) => {
    const clear = event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLocaleLowerCase() === "k";
    const sequence = clear ? null : macTerminalSequence(event);
    if (!clear && sequence === null) return true;
    if (event.type === "keydown") {
      event.preventDefault();
      if (clear) terminal.clear?.();
      else if (sequence !== null && !isDisposed && !queue.isClosed && isVisible) enqueueInput(new TextEncoder().encode(sequence));
    }
    return false;
  });
  const binaryDisposable = terminal.onBinary?.((data) => {
    if (isDisposed || queue.isClosed || !isVisible) return;
    // xterm uses its binary event for legacy mouse encodings. Coordinates
    // belong to the source pane and the payload is already one byte per code unit.
    sendProtocolInput(Uint8Array.from(data, (character) => character.charCodeAt(0)));
  });
  const resizeDisposable = terminal.onResize(({ cols, rows }) => {
    if (!isDisposed) {
      options.onResize?.(cols, rows);
    }
  });
  const pasteText = (clipboard: string): void => {
    // xterm's paste() does not clean the text it wraps in bracketed-paste markers.
    const text = stripPasteBrackets(clipboard);
    if (!text) return;
    const epoch = inputEpoch;
    const paste = (): void => {
      // The pane may have closed or been reassigned while the dialog was open.
      if (!isDisposed && !queue.isClosed && epoch === inputEpoch) terminal.paste?.(text);
    };
    if (hasPasteControlCharacters(text)) whenConfirmed(options.confirmControlPaste?.(), paste);
    else if (isMultilinePaste(text)) whenConfirmed(options.confirmMultilinePaste?.(pastedLineCount(text)), paste);
    else paste();
  };
  const pasteListener = (event: ClipboardEvent): void => {
    const text = event.clipboardData?.getData("text/plain");
    if (text === undefined) return;
    // Every text paste takes the cleaned path above instead of xterm's own.
    event.preventDefault();
    event.stopImmediatePropagation();
    pasteText(text);
  };
  terminal.textarea?.addEventListener("paste", pasteListener, true);
  let selectingSearchResult = false;
  const copySelection = async (): Promise<void> => {
    if (isDisposed || !isVisible) return;
    const text = terminal.getSelection?.();
    if (text) await options.writeSelectionClipboard?.(text);
  };
  const selectionDisposable = terminal.onSelectionChange?.(() => {
    if (!selectingSearchResult && options.copyOnSelect?.()) {
      void copySelection().catch(() => options.onSelectionCopyFailed?.());
    }
  });
  const osc52Disposable = terminal.parser?.registerOscHandler(52, (data) => {
    const request = parseOsc52Request(data);
    if (request.kind === "read") {
      options.onOsc52ReadBlocked?.();
      return true;
    }
    if (request.kind === "write") {
      whenConfirmed(options.confirmOsc52Write?.(request.text.length), () => {
        void options.writeOsc52Clipboard?.(request.text).catch(() => options.onOsc52WriteFailed?.());
      });
    }
    return true;
  });
  const osc7Disposable = terminal.parser?.registerOscHandler(7, (data) => {
    if (!isDisposed) options.onRemoteCwd?.(data);
    return true;
  });
  // xterm asks its own OSC 8 provider first, so an explicit hyperlink keeps
  // priority over a URL found in the same cells. Both reach the same handler.
  const onActivateLink = options.onActivateLink;
  const linkDisposable = onActivateLink ? terminal.registerLinkProvider?.({
    provideLinks(row, callback) {
      const links = isDisposed ? [] : findPlainLinks(terminal.buffer?.active, row - 1);
      callback(links.length === 0 ? undefined : links.map((link) => ({
        ...link,
        // A drag that starts and ends inside one URL selects text; it is not a click.
        ...linkCallbacks((text) => { if (!isDisposed && !terminal.getSelection?.()) onActivateLink(text, false); }, options.linkHint, () => container),
      })));
    },
  }) : undefined;

  const mountRenderer = (): void => {
    if (isDisposed || renderer) {
      return;
    }
    try {
      renderer = (options.rendererFactory ?? defaultRendererFactory)(terminal);
      contextLoss = renderer.onContextLoss?.(() => unmountRenderer());
    } catch {
      // xterm's default renderer remains active when WebGL is unavailable.
      renderer = undefined;
    }
  };

  const unmountRenderer = (): void => {
    contextLoss?.dispose();
    contextLoss = undefined;
    renderer?.dispose();
    renderer = undefined;
  };

  const write = (data: Uint8Array, acknowledge: boolean): void => {
    if (isDisposed) {
      return;
    }
    terminal.write(data, acknowledge ? () => {
      if (!isDisposed) {
        options.onParsedOutput?.(data);
        options.ackOutput?.(data.byteLength);
      }
    } : undefined);
  };

  if (visible) {
    fitTerminal();
    mountRenderer();
  }

  return {
    write(data: Uint8Array): void {
      // ACK uses the exact byte count supplied to xterm, rather than the
      // number of messages delivered to the renderer.
      write(data, true);
    },
    writeLocal(data: Uint8Array): void {
      write(data, false);
    },
    settleOutput(): Promise<void> {
      if (isDisposed) return Promise.resolve();
      return new Promise((resolve) => terminal.write(new Uint8Array(), resolve));
    },
    setVisible(nextVisible: boolean): void {
      if (isDisposed) {
        return;
      }
      if (nextVisible) {
        isVisible = true;
        fitTerminal();
        mountRenderer();
      } else {
        isVisible = false;
        unmountRenderer();
      }
    },
    setTheme(nextTheme: TerminalTheme, themes): void {
      if (isDisposed || !terminal.options) return;
      terminal.options.theme = terminalPalette(nextTheme, themes);
    },
    setFont(font: TerminalFont): void {
      if (isDisposed || !terminal.options) return;
      const family = font.family ?? defaultFontFamily();
      if (terminal.options.fontFamily === family && terminal.options.fontSize === font.size) return;
      terminal.options.fontFamily = family;
      terminal.options.fontSize = font.size;
      // The cell size changed, so the grid must be refitted; a hidden pane
      // refits when it becomes visible again.
      fitTerminal();
    },
    hasSelection: () => !!terminal.getSelection?.(),
    mouseReporting,
    copySelection,
    async pasteFromClipboard(): Promise<void> {
      const epoch = inputEpoch;
      const text = await options.readClipboard?.();
      // Clipboard reads are asynchronous. Keep a paste scoped to its pane.
      if (text && !isDisposed && isVisible && !queue.isClosed && epoch === inputEpoch
        && (!terminal.textarea || terminal.textarea === document.activeElement)) pasteText(text);
    },
    clearScreen(): void {
      // ED 2 and ED 3 clear the viewport and scrollback in xterm locally.
      write(new TextEncoder().encode("\x1b[2J\x1b[3J\x1b[H"), false);
    },
    focus(): void {
      if (!isDisposed && isVisible) {
        terminal.focus();
      }
    },
    flushInput(): Uint8Array[] {
      return queue.drain();
    },
    stopInput(): void { inputEpoch += 1; sendingInput = false; queue.close(); },
    resumeInput(): void { inputEpoch += 1; sendingInput = false; queue.reopen(); },
    search(query, searchOptions, direction, currentIndex): TerminalSearchResult {
      const found = findTerminalMatches(terminal.buffer?.active, query, searchOptions);
      if (found.invalidExpression) {
        terminal.clearSelection?.();
        return { index: -1, count: 0, match: null, invalidExpression: true };
      }
      if (!terminal.clearSelection || !terminal.scrollToLine || !terminal.select) {
        return { index: -1, count: 0, match: null, invalidExpression: false };
      }
      const searchTerminal: SearchTerminal = {
        buffer: { active: terminal.buffer?.active },
        clearSelection: () => terminal.clearSelection?.(),
        scrollToLine: (line) => terminal.scrollToLine?.(line),
        select: (column, row, length) => terminal.select?.(column, row, length),
      };
      selectingSearchResult = true;
      try { return selectTerminalMatch(searchTerminal, found.matches, currentIndex, direction, query); }
      finally { selectingSearchResult = false; }
    },
    clearSearch(): void { terminal.clearSelection?.(); },
    dispose(): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      dataDisposable.dispose();
      binaryDisposable?.dispose();
      mouseReports?.dispose();
      resizeDisposable.dispose();
      selectionDisposable?.dispose();
      terminal.textarea?.removeEventListener("paste", pasteListener, true);
      osc52Disposable?.dispose();
      osc7Disposable?.dispose();
      linkDisposable?.dispose();
      resizeObserver?.disconnect();
      unmountRenderer();
      queue.close();
      mount.remove();
      // xterm 5.4 schedules a viewport sync with setTimeout when it opens;
      // disposing first (a quick close, or a StrictMode remount) makes that
      // timer read a released renderer. Queue the disposal behind it.
      setTimeout(() => terminal.dispose(), 0);
    },
    get rendererMounted(): boolean {
      return renderer !== undefined;
    },
    get disposed(): boolean {
      return isDisposed;
    },
  };
}
