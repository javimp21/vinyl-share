// Link with the iPhone app (see ios/), which shows this page on the TV and keeps the buttons on the
// phone. The page says what is going on, and the app answers with the button that was pressed.

export type RemoteButton = 'toggle' | 'next' | 'previous' | 'sleeve' | 'title' | 'action';

export interface RemoteState {
  title: string;
  artist: string;
  playing: boolean;
  /** What the user has to know or do before there is music */
  message: string;
  /** Label of the button that solves it, if there is one */
  action: string;
  sleeve: boolean;
  keepTitle: boolean;
}

declare global {
  interface Window {
    webkit?: { messageHandlers?: { vinylShare?: { postMessage(state: RemoteState | null): void } } };
    vinylShareRemote?: (button: RemoteButton) => void;
  }
}

const app = window.webkit?.messageHandlers?.vinylShare;

export const isInApp = Boolean(app);

/** null: the page is no longer in TV mode, so it belongs on the phone */
export const tellApp = (state: RemoteState | null): void => app?.postMessage(state);
