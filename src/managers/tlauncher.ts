import { readFile, writeFile, readdir, cp, rename, rm } from "fs/promises";
import { exists, run, log, throwErr, tryCatch } from "../utils"
import { join, extname, resolve } from "path";
import { APP_NAME, IS_WIN32, LINUX_SHELL, MC_DIR, MC_DIR_ERROR_PATH, GAME_DIR, VERSIONS_DIR } from "../constants";
import UI from "./ui";
import { spawn } from "child_process";
import Process from "./process";
import App from "./app";

type TLProfiles = {
  userSet?: {
    selected?: {
      username?: string;
      type?: string;
    };
  };
};

export default class Tlauncher {
  private static readonly PROPS_FILE = join(MC_DIR as string, "tl.properties");
  private static readonly PROFILES_FILE = join(GAME_DIR, "tlauncher_profiles.json");
  private static readonly PROPS_VERSION_ENTRY = `${APP_NAME}=V1`;
  private static readonly FILENAME = IS_WIN32 ? "LL.exe" : "LL.sh";
  private static readonly FILE = join(MC_DIR as string, Tlauncher.FILENAME);
  private static readonly INSTALLER_URL = "https://dl.llaun.ch/legacy/installer";
  private static readonly LINUX_MC_INSTALLER_URL = "https://raw.githubusercontent.com/z-Eduard005/linux-mc-installer/main/installer.sh";
  private static readonly ALLOWED_ACCOUNT_TYPES = ["minecraft", "ely"];
  private static readonly REQUIRED_PROPS = [
    "minecraft.versions.old_alpha=false",
    "minecraft.versions.old_beta=false",
    "minecraft.versions.sub.old_release=false",
    "minecraft.versions.pending=false",
    "minecraft.versions.launcher=false",
    "minecraft.versions.snapshot=false",
    "minecraft.versions.only-installed=false",
    "minecraft.versions.release=true",
    "minecraft.versions.sub.remote=true",
    "minecraft.versions.modified=true",
    "minecraft.servers.promoted.ingame=false",
    "minecraft.onlaunch=exit",
    "minecraft.gamedir.separate=version",
  ];

  private static addProps(props: string, requiredProps: string | string[]) {
    const replaceEntry = (str: string, searchVal: string, replaceVal: string) => {
      return str.replace(new RegExp(`^${searchVal}.*$`, "m"), replaceVal);
    };

    const propsArray = Array.isArray(requiredProps) ? requiredProps : [requiredProps];
    propsArray.forEach(
      (entry) => {
        const key = entry.split("=")[0]!;
        props = props.includes(key)
          ? replaceEntry(props, key, entry)
          : `${props}\n${entry}`;
      }
    );

    const result = replaceEntry(props, Tlauncher.PROPS_VERSION_ENTRY.split("=")[0]!, "");
    return `${result}\n${Tlauncher.PROPS_VERSION_ENTRY}`;
  };

  static async initSettings() {
    await tryCatch(async () => {
      const props = await readFile(Tlauncher.PROPS_FILE, "utf8");

      let missing = false;
      for (const entry of Tlauncher.REQUIRED_PROPS) {
        if (!props.includes(entry)) {
          missing = true;
          break;
        }
      }

      if (missing) await writeFile(Tlauncher.PROPS_FILE, Tlauncher.addProps(props, Tlauncher.REQUIRED_PROPS), "utf8");
    }, `Error initializing tlauncher settings (check the destination folder - ${Tlauncher.PROPS_FILE})`);
  }

  static async chooseVersion(serverName: string) {
    await tryCatch(
      async () => {
        return writeFile(
          Tlauncher.PROPS_FILE,
          Tlauncher.addProps(
            await readFile(Tlauncher.PROPS_FILE, "utf8"),
            `login.version=${serverName}`
          ),
          "utf8"
        );
      },
      `Choose "${serverName}" version manually in tlauncher`,
      true
    );
  }

  private static async getSelectedAccount(): Promise<{ username: string; type: string } | null> {
    let account: { username: string; type: string } | null = null;

    await tryCatch(async () => {
      if (!(await exists(Tlauncher.PROFILES_FILE))) return;
      const json = JSON.parse(await readFile(Tlauncher.PROFILES_FILE, "utf8")) as TLProfiles;

      const selected = json.userSet?.selected;
      if (!selected?.username || !selected?.type) return;

      account = { username: selected.username.trim(), type: selected.type.trim() };
    }, "Failed to read TLauncher account settings", true);
    return account;
  }

  static async isValidAccount(): Promise<boolean> {
    const account = await Tlauncher.getSelectedAccount();
    if (!account) return false;
    return Tlauncher.ALLOWED_ACCOUNT_TYPES.includes(account.type);
  }

  static async getAccountName(): Promise<string> {
    return await tryCatch(async () => {
      const account = await Tlauncher.getSelectedAccount();
      if (!account) throwErr("Account not found in TLauncher settings");
      return account!.username;
    }, "Failed to read TLauncher account name");
  }

  static async open() {
    await tryCatch(
      async () => {
        await run(
          IS_WIN32
            ? `taskkill /f /fi "WINDOWTITLE eq Legacy*" /im javaw.exe 2>nul || ver>nul`
            : `ps aux | grep '[t]launcher' | grep ${Tlauncher.FILENAME.split(".")[0]}.exe | awk '{print $2}' | xargs -r kill`,
        );
        spawn(Tlauncher.FILE, {
          detached: true,
          stdio: "ignore",
          shell: false,
        }).unref();
      },
      `Tlauncher not launched automatically (check path: ${Tlauncher.FILE})`,
      true
    );
  }

  static async install() {
    const IS_VALID_MC_PATH = MC_DIR !== MC_DIR_ERROR_PATH; // error path appears when steam-proton setup doesnt have PFX_FLAG_FILE
    const PARENT_MC_DIRS_EXISTS = await exists(resolve(MC_DIR, "..")) || await exists(resolve(MC_DIR, "..", ".."));

    if (!await exists(MC_DIR)) {
      if (IS_VALID_MC_PATH && PARENT_MC_DIRS_EXISTS) {
        throwErr(`Your tlauncher installed incorrectly!\nPlease delete it in order to install the program:\n${resolve(MC_DIR, "..", "..")}`);
      }
    } else if (IS_VALID_MC_PATH) return;

    log(
      `This server works only with legacy-launcher${IS_WIN32 ? "\nInstall tlauncher first (from opening link) and try later..." : ` and steam-proton setup\nInstalling using script:\n'${Tlauncher.LINUX_MC_INSTALLER_URL}'`}`, "warning"
    );

    if (IS_WIN32) log("\nPlease restart, after tlauncher installed", "success");
    await tryCatch(
      async () => {
        return await run(
          IS_WIN32 ? `start ${Tlauncher.INSTALLER_URL}` : `${LINUX_SHELL} -lc "$(curl -fsSL ${Tlauncher.LINUX_MC_INSTALLER_URL})"`,
          { inherit: true }
        );
      }, "Error while installing tlauncher (check your internet)"
    )
    if (!IS_WIN32) log("\nPlease restart, after tlauncher installed", "success");

    await Process.stop();
  }

  static async installedVersions(excludeNames: string[] = []): Promise<string[]> {
    return await tryCatch(async () => {
      if (!(await exists(VERSIONS_DIR))) return [];

      const entries = await readdir(VERSIONS_DIR, { withFileTypes: true });
      const dirs = entries.filter(e => e.isDirectory()).map(e => e.name).filter(d => !excludeNames.includes(d));
      const hasJar = await Promise.all(dirs.map(d => exists(join(VERSIONS_DIR, d, `${d}.jar`))));
      return dirs.filter((_, i) => hasJar[i]).sort();
    }, "Failed to read installed versions");
  }

  static async setupServerVersion(sourceVersion: string, serverName: string) {
    await tryCatch(async () => {
      const loader = UI.loader("Setting up server version...");

      const srcDir = join(VERSIONS_DIR, sourceVersion);
      const dstDir = join(VERSIONS_DIR, serverName);

      await rm(dstDir, { recursive: true, force: true });
      await cp(srcDir, dstDir, { recursive: true });

      const files = await readdir(dstDir);
      for (const file of files) {
        const ext = extname(file);
        if (ext === ".jar" || ext === ".json" || ext === ".bak") {
          const oldPath = join(dstDir, file);
          const newName = ext === ".bak"
            ? `${serverName}.jar.bak`
            : `${serverName}${ext}`;
          const newPath = join(dstDir, newName);
          if (oldPath !== newPath) await rename(oldPath, newPath);
        }
      }

      const jsonFile = join(dstDir, `${serverName}.json`);
      const json = JSON.parse(await readFile(jsonFile, "utf8"));
      for (const key of ["id", "jar", "family"]) {
        if (json[key] !== undefined) json[key] = serverName;
      }
      await writeFile(jsonFile, JSON.stringify(json, null, 2), "utf8");

      await writeFile(join(dstDir, App.INSTANCE_FLAG_FILENAME), "", "utf8");
      loader.stop();
    }, `Failed to setup server version for "${serverName}"`);
  }
}
