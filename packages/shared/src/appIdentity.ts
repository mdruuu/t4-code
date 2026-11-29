/**
 * T4 Code is an unofficial fork of T3 Code. Every name an installed app is known by lives here,
 * so the fork never shares a data directory, bundle identity, command, URL scheme or update feed
 * with an installed T3 Code. Wire protocols, package scopes and the `T3CODE_*` variables a server
 * reads stay upstream's, so T4 clients and servers still talk to T3 ones.
 */
export const APP_IDENTITY = {
  baseName: "T4 Code",
  /** The default home under the user's home directory; `T4CODE_HOME` overrides it. */
  homeDirectoryName: ".t4",
  homeEnvironmentVariable: "T4CODE_HOME",
  cliCommand: "t4",
  desktopAppId: "com.mdruuu.t4code",
  desktopDevelopmentAppId: "com.mdruuu.t4code.dev",
  desktopUserDataName: "t4code",
  desktopDevelopmentUserDataName: "t4code-dev",
  linuxExecutableName: "t4code",
  linuxWindowClass: "com.mdruuu.T4Code",
  artifactPrefix: "T4-Code",
  /** Only this repository's releases may update a T4 build; unset, builds never update. */
  updateRepositoryEnvironmentVariable: "T4CODE_DESKTOP_UPDATE_REPOSITORY",
  upstream: {
    name: "T3 Code",
    repository: "https://github.com/pingdotgg/t3code",
    baseline: "v0.1.13",
  },
} as const;
