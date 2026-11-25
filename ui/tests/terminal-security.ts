import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { createTerminalSession } from "../src/terminal/session";
import { activateTerminalLink } from "../src/terminal/security";
import { isMacOS } from "../src/window/platform";

const results: { name: string; passed: boolean; errors: string[] }[] = [];
const input: Uint8Array[] = [];
const clipboard: string[] = [];
const activated: string[] = [];
const hiddenTargets: boolean[] = [];
let allowWrite = false;
let allowPaste = false;
let writePrompts = 0;
let pastePrompts = 0;
let controlPrompts = 0;
let blockedReads = 0;
let parsed: (() => void) | undefined;
const container = document.querySelector<HTMLDivElement>("#terminal");
if (!container) throw new Error("Missing test terminal");
const session = createTerminalSession(container, false, {
  sendInput: async bytes => { input.push(bytes); },
  ackOutput: () => parsed?.(),
  confirmOsc52Write: () => { writePrompts++; return allowWrite; },
  writeOsc52Clipboard: async text => { clipboard.push(text); },
  onOsc52ReadBlocked: () => { blockedReads++; },
  confirmMultilinePaste: () => { pastePrompts++; return allowPaste; },
  confirmControlPaste: () => { controlPrompts++; return false; },
  onActivateLink: (uri, hidden) => { activated.push(uri); hiddenTargets.push(hidden); },
});
const frames = async (): Promise<void> => {
  for (let frame = 0; frame < 3; frame++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
};
/** Hover, press and release on one rendered character, as a real click would. */
// Links open with Ctrl+click, or Command+click on macOS.
const openKey: MouseEventInit = isMacOS() ? { metaKey: true } : { ctrlKey: true };
const clickCharacter = async (rowText: string, character: string, keys: MouseEventInit = openKey): Promise<void> => {
  await frames();
  const row = [...container.querySelectorAll<HTMLElement>(".xterm-rows > div")].find(candidate => candidate.textContent?.includes(rowText));
  const screen = container.querySelector<HTMLElement>(".xterm-screen");
  if (!row || !screen) throw new Error("Missing rendered link row");
  let remaining = (row.textContent ?? "").indexOf(character);
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let box: DOMRect | undefined;
  for (let node = walker.nextNode(); node && !box; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (remaining < length) {
      const range = document.createRange();
      range.setStart(node, remaining);
      range.setEnd(node, remaining + 1);
      box = range.getBoundingClientRect();
    } else remaining -= length;
  }
  if (!box) throw new Error("Missing rendered link character");
  for (const type of ["mousemove", "mousedown", "mouseup"]) {
    screen.dispatchEvent(new MouseEvent(type, {
      clientX: box.left + box.width / 2, clientY: box.top + box.height / 2,
      bubbles: true, cancelable: true, button: 0, buttons: type === "mousedown" ? 1 : 0, detail: 1, ...keys,
    }));
    await frames();
  }
};
function check(name: string, condition: boolean): void {
  results.push({ name, passed: condition, errors: condition ? [] : ["Policy assertion failed"] });
  if (!condition) throw new Error(name);
}
async function write(value: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("xterm parse timeout")), 3000);
    parsed = () => { clearTimeout(timer); parsed = undefined; resolve(); };
    session.write(new TextEncoder().encode(value));
  });
}
function paste(text: string, textarea: HTMLTextAreaElement): ClipboardEvent {
  const data = new DataTransfer();
  data.setData("text/plain", text);
  const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
  textarea.dispatchEvent(event);
  return event;
}
async function hiddenSelectionRegression(): Promise<void> {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;top:0;left:0;width:640px;height:160px";
  document.body.appendChild(host);
  const terminal = new Terminal({ cols: 40, rows: 5, scrollback: 1000, allowProposedApi: true });
  const settle = async (): Promise<void> => {
    for (let frame = 0; frame < 3; frame++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  };
  const append = async (data: string): Promise<void> => new Promise<void>(resolve => terminal.write(data, resolve));
  let observer: MutationObserver | undefined;
  try {
    terminal.open(host);
    await append("alpha\r\n");
    await settle();
    host.hidden = true;
    await settle();
    const rows = host.querySelector(".xterm-rows");
    if (!rows) throw new Error("Missing real DOM renderer");
    let mutations = 0;
    observer = new MutationObserver(records => { mutations += records.length; });
    observer.observe(rows, { childList: true, subtree: true, attributes: true });
    await append("alpha\r\n".repeat(60));
    terminal.select(0, terminal.buffer.active.baseY, 5);
    await settle();
    check("hidden-selection-and-scroll-do-not-redraw-DOM-rows", mutations === 0);
    check("hidden-selection-keeps-logical-state", terminal.getSelection() === "alpha");
    host.hidden = false;
    await settle();
    check("visible-again-renders-latest-hidden-selection", !!host.querySelector(".xterm-selection")?.childElementCount);
    host.hidden = true;
    await settle();
    terminal.clearSelection();
    await settle();
    host.hidden = false;
    await settle();
    check("visible-again-applies-hidden-selection-clear", host.querySelector(".xterm-selection")?.childElementCount === 0);
  } finally {
    observer?.disconnect();
    terminal.dispose();
    host.remove();
  }
}
try {
  await write("\x1b]52;c;?\x07");
  check("OSC52-read-denied-without-terminal-reply", blockedReads === 1 && input.length === 0);
  await write("\x1b]52;c;SGVsbG8=\x07");
  check("OSC52-write-requires-consent", writePrompts === 1 && clipboard.length === 0);
  allowWrite = true;
  await write("\x1b]52;c;SGVs");
  check("fragmented-OSC52-waits-for-terminator", writePrompts === 1 && clipboard.length === 0);
  await write("bG8=\x1b\\");
  check("approved-fragmented-OSC52-write", writePrompts === 2 && clipboard.length === 1 && clipboard[0] === "Hello");
  await write("\x1b]52;c;%%%\x07");
  check("malformed-OSC52-does-not-write", writePrompts === 2 && clipboard.length === 1);
  const textarea = container.querySelector<HTMLTextAreaElement>("textarea");
  if (!textarea) throw new Error("Missing real xterm input");
  await write("\x1b[?2004h");
  const denied = paste("first\nsecond", textarea);
  check("multiline-paste-denied-before-input", denied.defaultPrevented && pastePrompts === 1 && input.length === 0);
  allowPaste = true;
  const accepted = paste("first\nsecond", textarea);
  await new Promise(resolve => setTimeout(resolve, 0));
  const bytes = new TextDecoder().decode(input[0]);
  check("approved-paste-keeps-bracketed-paste-markers", accepted.defaultPrevented && pastePrompts === 2 && input.length === 1 && bytes.startsWith("\x1b[200~") && bytes.endsWith("\x1b[201~"));
  const single = paste("echo safe\x1b[201~text", textarea);
  await new Promise(resolve => setTimeout(resolve, 0));
  check("single-line-paste-cannot-end-the-bracket-early", single.defaultPrevented && input.length === 2
    && new TextDecoder().decode(input[1]) === "\x1b[200~echo safetext\x1b[201~");
  paste("ls\x0f", textarea);
  await new Promise(resolve => setTimeout(resolve, 0));
  check("control-character-paste-denied-before-input", controlPrompts === 1 && pastePrompts === 2 && input.length === 2);
  let opened = 0;
  check("non-http-link-denied-before-open", !activateTerminalLink("mailto:synthetic@example.test", () => false, () => { opened++; }) && opened === 0);
  check("approved-non-http-link-opens-once", activateTerminalLink("mailto:synthetic@example.test", () => true, () => { opened++; }) && opened === 1);
  check("web-link-with-user-name-denied-before-open", !activateTerminalLink("https://synthetic.example.test@other.example.test/", () => false, () => { opened++; }) && opened === 1);
  await write("\r\nplain https://synthetic.example.test/docs. end\r\nother ssh://synthetic.example.test/x end\r\n");
  const found = session.search("synthetic.example", { caseSensitive: true, regex: false }, 1, -1);
  check("search-reads-the-real-xterm-buffer", found.count === 2 && found.index === 0);
  session.clearSearch();
  await clickCharacter("plain https://", "y", {});
  check("plain-click-does-not-open-a-link", activated.length === 0);
  await clickCharacter("plain https://", "y");
  check("plain-text-web-link-activates-without-trailing-punctuation", activated.length === 1 && activated[0] === "https://synthetic.example.test/docs");
  await clickCharacter("other ssh://", "y");
  check("plain-text-non-web-scheme-is-not-a-link", activated.length === 1);
  // One word: xterm renders spaces inside a hyperlink as no-break spaces.
  await write("\x1b]8;;https://hidden.example.test/\x07hyperlinked\x1b]8;;\x07 end\r\n");
  await clickCharacter("hyperlinked", "k");
  check("OSC8-link-reports-a-hidden-target", activated.length === 2 && activated[1] === "https://hidden.example.test/"
    && hiddenTargets[0] === false && hiddenTargets[1] === true);
  session.dispose();
  paste("first\nsecond", textarea);
  check("disposed-paste-listener-does-not-prompt", pastePrompts === 2);
  await hiddenSelectionRegression();
} catch (error) {
  results.push({ name: "harness", passed: false, errors: [error instanceof Error ? error.message : "Unknown test failure"] });
} finally {
  session.dispose();
  const report = {
    passed: results.length === 22 && results.every(result => result.passed),
    limitation: "Real browser/xterm policy integration with an isolated clipboard adapter; no host clipboard reads/writes or native WebView2 acceptance.",
    results,
  };
  const output = document.querySelector<HTMLElement>("#result");
  if (output) output.dataset.report = encodeURIComponent(JSON.stringify(report));
  document.title = report.passed ? "PASS: terminal security" : "FAIL: terminal security";
}
