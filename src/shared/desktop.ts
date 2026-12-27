// Set by the IEM desktop app (offline edition) before the screens load.
// On the website this is undefined, so nothing changes there.
interface DesktopInfo {
  edition: 'ssd';
  version?: string;
  school?: { name: string; slug: string };
}

export const desktopInfo: DesktopInfo | undefined =
  typeof window !== 'undefined' ? (window as unknown as { __IEM_DESKTOP__?: DesktopInfo }).__IEM_DESKTOP__ : undefined;

export const isDesktop = !!desktopInfo;
