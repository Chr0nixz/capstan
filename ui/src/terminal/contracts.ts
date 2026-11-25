import type { TauriChannel } from "./bridge";
import type { Report, Scenario, SourceSample } from "../benchmark/contracts";
import type { ExactU64 } from "../sftp/contracts";
import type { Snippet, SnippetGroup } from "../snippets/contracts";
import type { ConnectionId, ConnectionSnapshot, ExactGeneration } from "../connections/contracts";
import type { CustomThemeId, DesktopPreference, DesktopPreferences, TerminalTheme, TerminalThemeDefinition, ThemePreview } from "../themes/contracts";
import type { UpdateStatus } from "../update/contracts";

export type TerminalSessionId = string & { readonly terminalSession: unique symbol };
export type TabId = string & { readonly tab: unique symbol };
export type HostId = string & { readonly host: unique symbol };
export type CredentialId = string & { readonly credential: unique symbol };
export type GroupId = string & { readonly group: unique symbol };
export type AgentProvider = "open_ssh" | "pageant";
export type { TerminalTheme } from "../themes/contracts";
export type AgentIdentityView = { algorithm: string; fingerprint: string };
export type BackupImportMode = "merge" | "overwrite";
export type BackupPreview = {
  baseRevision: number;
  hostCount: number;
  groupCount: number;
  credentialCount: number;
  trustCount: number;
  snippetGroupCount: number;
  snippetCount: number;
  duplicateHosts: { existingName: string; incomingName: string; target: string; port: number }[];
  trustConflicts: { target: string; port: number; existingFingerprint: string; incomingFingerprint: string }[];
};
export type LocalTerminalOptions = { shell_id?: string; working_directory?: string; launch_request_id?: string };
export type LocalShellProfile = { id: string; name: string; is_wsl: boolean };
export type TerminalLaunch =
  | { kind: "local"; options: LocalTerminalOptions }
  | { kind: "ssh"; host_id: HostId; attempt_id: string; theme: TerminalTheme; reconnect?: { connectionId: ConnectionId; expectedGeneration: ExactGeneration } };
export type LaunchRequestView = { requestId: string; kind: "focus" | "local" | "host" | "ssh"; display: string };
export type LaunchDetails =
  | { kind: "focus" }
  | { kind: "local" }
  | { kind: "host"; hostId: HostId }
  | { kind: "ssh"; target: { username: string | null; host: string; port: number } };
export type HostView = {
  id: HostId; name: string; address: string; port: number; username: string; credential_id: CredentialId;
  group_id: GroupId | null; tags: string[]; favorite: boolean; revision: number;
  working_directory: string | null; startup_command: string | null; encoding: string; theme: string; agent_forwarding: boolean;
  /** Explicit production mark; groups can also pass it down (see hosts/identity). */
  production: boolean;
  /** The saved host this one is reached through, like OpenSSH ProxyJump. */
  jump_host_id: HostId | null;
  /** Trusts the host key under this name instead of the address, like OpenSSH HostKeyAlias. */
  host_key_alias?: string | null;
};
export type CredentialView = { id: CredentialId; name: string; revision: number; kind: string };
export type SshConfigNote = "local_user" | "default_identity" | "identity_unavailable" | "proxy_unsupported" | "several_identities";
export type SshConfigHost = {
  index: number; alias: string; address: string; port: number; username: string;
  identityFile: string | null; encrypted: boolean; notes: SshConfigNote[]; saved: boolean;
  /** Index of the host this one is reached through; importing this host imports that one too. */
  jump: number | null;
};
export type SshConfigPreview = { token: string | null; hosts: SshConfigHost[]; skipped: ("invalid_host" | "match_block" | "include")[] };
export type GroupView = { id: GroupId; name: string; parent_id: GroupId | null; production: boolean };
export type VaultStatus = { exists: boolean; unlocked: boolean; revision: number | null; epoch: number };
export type VaultRecoveryCandidate = { token: string; kind: "pending" | "backup"; revision: number };
export type TrustedHostKeyView = { target: string; port: number; algorithm: string; fingerprint: string; first_trusted_at: number };
export type VaultPreferences = { auto_lock_minutes: number | null; disconnect_on_lock: boolean };
export type TrustChallenge = {
  challengeId: string; attemptId: string; hostId: HostId; hostRevision: number;
  target: string; port: number; algorithm: string; publicKey: string; fingerprint: string;
  knownAlgorithm: string | null; knownFingerprint: string | null; keyChanged: boolean;
};
export type RuntimeSelection = {
  source: "Bundled" | "System";
  path: string | null;
  version: string | null;
  architecture: string;
  reason: string;
};
export type OutputMetrics = {
  queued_bytes: number;
  in_flight_bytes: number;
  max_outstanding_bytes: number;
  input_bytes: number;
  output_bytes: number;
  frame_count: number;
  max_pending_bytes: number;
  max_in_flight_bytes: number;
  pause_count: number;
  resume_count: number;
  canceled: boolean;
  channel_closed: boolean;
};
export type TerminalSnapshot = {
  id: TerminalSessionId;
  state: "running" | "exited" | "cancelled" | "error";
  exit_code: number | null;
  error_code: string | null;
  metrics: OutputMetrics;
};
export type StartedTerminal =
  | { kind: "local"; id: TerminalSessionId; runtime: RuntimeSelection }
  | { kind: "ssh"; id: TerminalSessionId; hostId: HostId; connectionId: string; generation?: ExactGeneration };
export type CommandError = { code: string };
export type WindowCommand = "minimize_window" | "toggle_maximize_window" | "close_window";
export type SnapBounds = { x: number; y: number; width: number; height: number; scale: number };

export type HelloStatus = { available: boolean; enabled: boolean; invalidated: boolean };

export type Commands = {
  vault_hello_status: { args: undefined; result: HelloStatus };
  enable_vault_hello: { args: { locale: string }; result: void };
  disable_vault_hello: { args: undefined; result: void };
  unlock_vault_hello: { args: undefined; result: void };
  load_desktop_preferences: { args: { locale: string }; result: DesktopPreferences };
  save_desktop_preference: { args: { preference: DesktopPreference; value: boolean }; result: DesktopPreferences };
  save_quake_preferences: { args: { enabled: boolean; hotkey: string | null; heightPercent: number }; result: DesktopPreferences };
  save_terminal_font: { args: { family: string | null; size: number }; result: DesktopPreferences };
  quake_status: { args: undefined; result: { enabled: boolean; errorCode: string | null } };
  update_status: { args: undefined; result: UpdateStatus };
  check_update: { args: undefined; result: UpdateStatus };
  cancel_update: { args: undefined; result: undefined };
  save_update_preference: { args: { enabled: boolean }; result: undefined };
  update_activity: { args: undefined; result: boolean };
  install_update: { args: { id: string; confirmed: boolean; confirmActivity: boolean }; result: undefined };
  list_launch_requests: { args: undefined; result: LaunchRequestView[] };
  inspect_launch_request: { args: { requestId: string }; result: LaunchDetails };
  match_launch_hosts: { args: { requestId: string }; result: string[] };
  dismiss_launch_request: { args: { requestId: string }; result: void };
  clear_recent_hosts: { args: undefined; result: void };
  open_diagnostics_folder: { args: undefined; result: void };
  list_terminal_themes: { args: undefined; result: TerminalThemeDefinition[] };
  preview_terminal_themes: { args: { locale: string }; result: ThemePreview | null };
  save_terminal_theme_preview: { args: { token: string }; result: TerminalThemeDefinition[] };
  discard_terminal_theme_preview: { args: { token: string }; result: undefined };
  rename_terminal_theme: { args: { id: CustomThemeId; name: string }; result: TerminalThemeDefinition[] };
  delete_terminal_theme: { args: { id: CustomThemeId }; result: TerminalThemeDefinition[] };
  acknowledge_transfer_failure: { args: { id: string; version: string }; result: undefined };
  connection_snapshots: { args: undefined; result: ConnectionSnapshot[] };
  reconnect_connection: { args: { connectionId: ConnectionId; expectedGeneration: ExactGeneration; attemptId: string; locale: string }; result: ConnectionSnapshot };
  disconnect_connection: { args: { connectionId: ConnectionId; expectedGeneration: ExactGeneration }; result: ConnectionSnapshot };
  load_sftp_panel_preferences: { args: undefined; result: unknown };
  save_sftp_panel_preferences: { args: { layout: import("../sftp/panelPreferences").PanelLayout; session: string; sequence: import("../sftp/contracts").ExactU64 }; result: void };
  attach_sftp: { args: { terminal: TerminalSessionId }; result: unknown };
  detach_sftp: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId }; result: void };
  update_remote_cwd: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; generation: import("../sftp/contracts").ExactU64; sequence: import("../sftp/contracts").ExactU64; uri: string }; result: unknown };
  configure_remote_cwd_aliases: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; generation: import("../sftp/contracts").ExactU64; aliases: string[] | null }; result: unknown };
  list_remote_directory: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; path: string }; result: unknown };
  next_remote_directory_page: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; revision: import("../sftp/contracts").ExactU64 }; result: unknown };
  release_remote_entries: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entries: import("../sftp/contracts").RemoteEntryId[] }; result: void };
  create_remote_entry: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; parent: string; name: string; directory: boolean }; result: void };
  prepare_remote_mutation: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entry: import("../sftp/contracts").RemoteEntryId; mutation: import("../sftp/contracts").Mutation }; result: import("../sftp/contracts").Confirmation };
  apply_remote_mutation: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; token: string }; result: void };
  prepare_remote_tree_delete: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entry: import("../sftp/contracts").RemoteEntryId }; result: unknown };
  apply_remote_tree_delete: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; token: string }; result: unknown };
  cancel_remote_tree_delete: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; token: string }; result: void };
  preview_shell_integration: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entry: import("../sftp/contracts").RemoteEntryId; shell: "bash" | "zsh"; action: "install" | "uninstall" }; result: unknown };
  apply_shell_integration: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entry: import("../sftp/contracts").RemoteEntryId; token: string }; result: unknown };
  select_remote_editor: { args: { locale: string }; result: string | null };
  remote_editor_configuration: { args: undefined; result: string | null };
  begin_remote_edit: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entry: import("../sftp/contracts").RemoteEntryId; editorId: string }; result: unknown };
  remote_edit_snapshot: { args: undefined; result: unknown };
  discover_remote_edit_residuals: { args: undefined; result: void };
  retry_remote_edit: { args: { id: string; terminal: TerminalSessionId | null; session: import("../sftp/contracts").SftpSessionId | null }; result: unknown };
  cleanup_remote_edit_temporaries: { args: { id: string; terminal: TerminalSessionId | null; session: import("../sftp/contracts").SftpSessionId | null }; result: unknown };
  resolve_remote_edit_conflict: { args: { id: string; decision: "keep_remote" | "keep_local_as_new" | "replace_remote"; newName: string | null }; result: unknown };
  close_remote_edit: { args: { id: string; action: "save_local_copy" | "discard" | "keep_for_recovery"; locale: string }; result: boolean };
  select_transfer_source: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; parent: string; locale: string }; result: unknown };
  enqueue_native_drop: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; parent: string; token: string }; result: unknown };
  arm_native_drop: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; parent: string }; result: string };
  disarm_native_drop: { args: { token: string }; result: void };
  prepare_native_export: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entry: import("../sftp/contracts").RemoteEntryId }; result: unknown };
  native_export_snapshot: { args: undefined; result: unknown };
  release_native_export: { args: { token: string }; result: void };
  start_native_export: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; token: string }; result: boolean };
  select_transfer_destination: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entry: import("../sftp/contracts").RemoteEntryId; locale: string }; result: unknown };
  release_transfer_selection: { args: { token: string }; result: void };
  enqueue_transfer: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; selection: string; target: { kind: "upload"; parent: string; name: string } | { kind: "upload_tree"; parent: string; relative: string } | { kind: "download"; entry: import("../sftp/contracts").RemoteEntryId } }; result: string };
  select_transfer_folder_plan: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; parent: string; locale: string }; result: unknown };
  select_transfer_folder_download_plan: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; entry: import("../sftp/contracts").RemoteEntryId; locale: string }; result: unknown };
  resolve_transfer_tree_plan: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; token: string; revision: string; decisions: import("../transfers/tree").TreeDecision[] }; result: unknown };
  release_transfer_tree_plan: { args: { token: string }; result: void };
  transfer_snapshot: { args: undefined; result: unknown };
  transfer_recovery_snapshot: { args: undefined; result: unknown };
  cancel_transfer: { args: { id: string }; result: void };
  pause_transfer: { args: { id: string }; result: void };
  resume_transfer: { args: { id: string }; result: void };
  retry_transfer: { args: { id: string }; result: void };
  retry_transfer_on_session: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; id: string }; result: void };
  retry_transfer_with_selection: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; id: string; selection: string }; result: void };
  retry_recovered_transfer_upload: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; id: string; selection: string }; result: void };
  select_recovered_transfer_destination: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; id: string; locale: string }; result: unknown };
  retry_recovered_transfer_download: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; id: string; selection: string }; result: void };
  cleanup_recovered_transfer_download: { args: { id: string; selection: string }; result: void };
  cleanup_recovered_transfer_upload: { args: { terminal: TerminalSessionId; session: import("../sftp/contracts").SftpSessionId; id: string }; result: void };
  forget_recovered_transfer: { args: { id: string }; result: void };
  resolve_transfer_conflict: { args: { id: string; revision: import("../sftp/contracts").ExactU64; decision: import("../transfers/contracts").Decision }; result: void };
  confirm_transfer_exit: { args: undefined; result: void };
  list_local_shells: { args: undefined; result: LocalShellProfile[] };
  m0_benchmark_enabled: { args: undefined; result: boolean };
  m0_benchmark_mixed: { args: undefined; result: boolean };
  m2_benchmark_round: { args: undefined; result: number | null };
  m2_start_load: { args: { terminal: TerminalSessionId; direction: "upload" | "download" }; result: string };
  m2_load_active: { args: { id: string }; result: boolean };
  m2_finish_load: { args: { id: string }; result: void };
  m2_cancel_load: { args: { id: string }; result: void };
  m0_start_fixture: { args: { scenario: Scenario; backend?: "local" | "ssh" | "ssh_alternate"; onOutput: TauriChannel<ArrayBuffer>; onStatus: TauriChannel<TerminalSnapshot> }; result: StartedTerminal };
  m0_source_sample: { args: { id: TerminalSessionId }; result: SourceSample };
  m0_registered_sessions: { args: undefined; result: number };
  m0_finish_report: { args: { report: Report }; result: void };
  "plugin:snap-layout|update_snap_bounds": { args: { bounds: SnapBounds }; result: void };
  "plugin:snap-layout|detach_snap_bounds": { args: undefined; result: void };
  start_local_terminal: {
    args: { options: LocalTerminalOptions; onOutput: TauriChannel<ArrayBuffer>; onStatus: TauriChannel<TerminalSnapshot> };
    result: StartedTerminal;
  };
  start_ssh_terminal: {
    args: { hostId: HostId; attemptId: string; reconnect?: { connectionId: ConnectionId; expectedGeneration: ExactGeneration }; locale: string; onOutput: TauriChannel<ArrayBuffer>; onStatus: TauriChannel<TerminalSnapshot> };
    result: StartedTerminal;
  };
  cancel_ssh_attempt: { args: { attemptId: string }; result: void };
  answer_host_trust: { args: { challengeId: string; accepted: boolean }; result: void };
  vault_status: { args: undefined; result: VaultStatus };
  initialize_vault: { args: { locale: string }; result: void };
  unlock_vault: { args: { locale: string }; result: void };
  list_vault_recovery_candidates: { args: { locale: string }; result: VaultRecoveryCandidate[] };
  restore_vault_recovery_candidate: { args: { token: string; locale: string }; result: void };
  lock_vault: { args: undefined; result: void };
  vault_preferences: { args: undefined; result: VaultPreferences };
  update_vault_preferences: { args: { autoLockMinutes: number | null; disconnectOnLock: boolean; expectedRevision: number }; result: number };
  change_vault_master_password: { args: { expectedRevision: number; locale: string }; result: void };
  export_vault_backup: { args: { locale: string }; result: void };
  preview_vault_backup: { args: { expectedRevision: number; expectedEpoch: number; locale: string }; result: { token: string; preview: BackupPreview } };
  cancel_vault_backup_preview: { args: { token: string }; result: void };
  import_vault_backup: { args: { token: string; mode: BackupImportMode; expectedRevision: number; expectedEpoch: number }; result: number };
  record_user_activity: { args: undefined; result: void };
  check_vault_auto_lock: { args: undefined; result: boolean };
  open_external_url: { args: { url: string; confirmedNonHttp: boolean }; result: void };
  list_hosts: { args: undefined; result: HostView[] };
  list_credentials: { args: undefined; result: CredentialView[] };
  list_groups: { args: undefined; result: GroupView[] };
  list_snippets: { args: undefined; result: Snippet[] };
  list_snippet_groups: { args: undefined; result: SnippetGroup[] };
  save_snippet: { args: { snippet: Snippet; expectedRevision: ExactU64 }; result: ExactU64 };
  save_snippet_group: { args: { group: SnippetGroup; expectedRevision: ExactU64 }; result: ExactU64 };
  delete_snippet: { args: { id: string; expectedRevision: ExactU64 }; result: ExactU64 };
  delete_snippet_group: { args: { id: string; expectedRevision: ExactU64 }; result: ExactU64 };
  list_trusted_host_keys: { args: undefined; result: TrustedHostKeyView[] };
  forget_trusted_host_key: { args: { target: string; port: number; fingerprint: string; expectedRevision: number }; result: number };
  list_agent_identities: { args: { provider: AgentProvider }; result: AgentIdentityView[] };
  create_password_credential: { args: { name: string; locale: string }; result: CredentialId };
  create_agent_credential: { args: { name: string; agent: AgentProvider; fingerprint: string }; result: CredentialId };
  import_private_key_credential: { args: { name: string; locale: string }; result: CredentialId };
  add_private_key_file_credential: { args: { name: string; locale: string }; result: CredentialId };
  create_interactive_credential: { args: { name: string }; result: CredentialId };
  quick_connect_host: { args: { text: string; credentialName: string }; result: { hostId: HostId; created: boolean } };
  preview_ssh_config_import: { args: undefined; result: SshConfigPreview };
  import_ssh_config: {
    args: { token: string; indices: number[]; locale: string; credentialName: string; groupName: string };
    result: { created: number; existing: number };
  };
  rename_credential: { args: { id: CredentialId; name: string; expectedRevision: number }; result: CredentialId };
  update_password_credential: { args: { id: CredentialId; expectedRevision: number; locale: string }; result: CredentialId };
  delete_credential: { args: { id: CredentialId; expectedRevision: number }; result: number };
  save_host: { args: { host: HostView; expectedRevision: number }; result: number };
  delete_host: { args: { id: HostId; expectedRevision: number }; result: number };
  save_group: { args: { group: GroupView; expectedRevision: number }; result: number };
  delete_group: { args: { id: GroupId; expectedRevision: number }; result: number };
  ack_terminal_output: { args: { id: TerminalSessionId; bytes: number }; result: void };
  resize_terminal: { args: { id: TerminalSessionId; columns: number; rows: number }; result: void };
  stop_terminal: { args: { id: TerminalSessionId }; result: void };
} & Record<WindowCommand, { args: undefined; result: void }>;
