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
  /** The environment variable that names another Chrome. */
  readonly executableVariable: string;
  /** How a missing Chromium gets onto this machine and where another browser is named. */
  readonly executable: string;
  /** The setting "0" starts Chromium without its own sandbox. */
  readonly sandboxVariable: string;
  readonly sandboxName: string;
  readonly sandboxValues: string;
  readonly sandboxSetting: string;
  /** The environment variable with the hosts whose invalid certificates the browser accepts, as a JSON list. */
  readonly insecureHostsVariable: string;
  readonly insecureHostsName: string;
  readonly insecureHostsSetting: string;
  /** Where the person who runs the machine allows a host. */
  readonly insecureHostsPlace: string;
}
