import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { homedir, tmpdir } from "os";

export const IS_WIN32 = process.platform === "win32";
export const LINUX_SHELL = "/bin/bash";
export const USER_NAME = process.env["USER"] || process.env["USERNAME"]!;
export const USER_DIR = homedir();

export const MC_REL_PATH = join(
  "AppData",
  "Roaming",
  ".tlauncher",
  "legacy",
  "Minecraft"
);

export const PFX_FLAG_FILE = join(
  USER_DIR,
  "Programs",
  "proton-legacylauncher",
  ".pfx-created"
);

export const EMAIL = "https://formsubmit.co/ajax/c1eb9f0468e563d933a0cd33c0c00f9b";
export const APP_VERSION = "1.6.10";
export const APP_NAME = "MultiplayerHub";
export const APP_DIR = IS_WIN32
  ? join(USER_DIR, "AppData", "Roaming", APP_NAME)
  : join(USER_DIR, `.${APP_NAME}`);

export const MC_DIR_ERROR_PATH = join(tmpdir(), `${APP_NAME}-MC_DIR_ERROR_PATH`);

export const MC_DIR = IS_WIN32
  ? join(USER_DIR, MC_REL_PATH)
  : existsSync(PFX_FLAG_FILE)
    ? join(
      USER_DIR,
      ".steam",
      "steam",
      "steamapps",
      "compatdata",
      readFileSync(PFX_FLAG_FILE, "utf8").trim(),
      "pfx",
      "drive_c",
      "users",
      "steamuser",
      MC_REL_PATH
    )
    : MC_DIR_ERROR_PATH;

export const GAME_DIR = join(MC_DIR, "game");
export const DESKTOP_DIR = join(USER_DIR, "Desktop");
export const INSTANCES_DIR = join(APP_DIR, "instances");
export const CONFIG_FILE = join(APP_DIR, ".config");
export const VERSIONS_DIR = join(GAME_DIR, "versions");
export const SERVER_READY_RGX = /Done \(\d+\.\d+s\)!/;
export const START_ART = `
╔═╦═╗     ╗  ╦        ╗                 ╦  ╦     ╦  
║ ║ ║     ║  ║  o     ║                 ║  ║     ║  
║ ║ ║ ╦ ╦ ║ ═╬═ ╦ ╔═╗ ║ ╔═╗ ╦ ╦ ╔═╗ ╦═╗ ╠══╣ ╦ ╦ ╠═╗
║ ║ ║ ║ ║ ║  ║  ║ ║ ║ ║ ╔═╣ ║ ║ ╠═╝ ║   ║  ║ ║ ║ ║ ║
╩ ╩ ╩ ╚═╝ ╩  ╚╝ ╩ ╠═╝ ╩ ╚═╚ ╚═╣ ╚═╝ ╩   ╩  ╩ ╚═╝ ╚═╝
                  ║           ║                     
                  ╩         ╚═╝                     `;

export const AGREEMENT_ART = `
╭────────────╮
│ ╔═╦═╗ ╦  ╦ │
│ ║ ║ ║ ║  ║ │
│ ║ ║ ║ ╠══╣ │
│ ║ ║ ║ ║  ║ │
│ ╩ ╩ ╩ ╩  ╩ │
╰────────────╯`;

// export const GRASS_LINE_ART = `
//               ╔══╗                             
//   ╔══╗        ║  ║  ╔══╗           ╔══╗     ╔══
// ══╝  ╚═════╗  ║  ╚══╝  ║  ╔══╗  ╔══╝  ╚═════╝  
//            ╚══╝        ╚══╝  ╚══╝              `;