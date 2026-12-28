/** How the program around the browser names its operations and settings, so that an error says what to do there. */
export interface BrowserWording {
  /** Whom a browser belongs to, such as run. */
  readonly owner: string;
  readonly navigate: string;
  readonly snapshot: string;
  readonly check: string;
  readonly operate: string;
  /** An operate call that appears in the video. */
  readonly shownOperate: string;
  readonly close: string;
  /** How a missing Chromium gets onto this machine and where another browser is named. */
  readonly executable: string;
  readonly sandboxValues: string;
  readonly sandboxSetting: string;
  readonly insecureHostsSetting: string;
  /** Where the person who runs the machine allows a host. */
  readonly insecureHostsPlace: string;
}
