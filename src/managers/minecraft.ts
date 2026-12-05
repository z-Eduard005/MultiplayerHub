import { join, relative, sep } from "path";
import { mkdir, open, readFile, readdir, readlink, rm, writeFile } from "fs/promises";
import { spawn } from "child_process";
import { exists, log, throwErr, tryCatch } from "../utils";
import { APP_DIR, APP_VERSION, GAME_DIR, IS_WIN32, MC_DIR, PFX_FLAG_FILE, USER_DIR, VERSIONS_DIR } from "../constants";
import Tlauncher from "./tlauncher";

type VersionRule = {
  action: "allow" | "disallow";
  os?: { name?: string; arch?: string };
  features?: Record<string, boolean>;
};

type VersionArgument = string | {
  value: string | string[];
  rules?: VersionRule[];
};

type VersionJson = {
  id?: string;
  jar?: string;
  mainClass: string;
  assets?: string;
  assetIndex?: { id?: string };
  javaVersion?: { component?: string; majorVersion?: number };
  minecraftArguments?: string;
  arguments?: {
    jvm?: VersionArgument[];
    game?: VersionArgument[];
  };
  libraries?: {
    name: string;
    rules?: VersionRule[];
    natives?: Record<string, string>;
    downloads?: { artifact?: { path?: string } };
  }[];
};

type AccountEntry = {
  username?: string;
  name?: string;
  displayName?: string;
  uuid?: string;
  type?: string;
  accessToken?: string;
  minecraft?: { token?: string };
};

type Profiles = {
  userSet?: {
    selected?: { username?: string; type?: string };
    list?: AccountEntry[];
  };
};

const DEFAULT_JVM_ARGS: VersionArgument[] = [
  "-Djava.library.path=${natives_directory}",
  "-Dminecraft.launcher.brand=${launcher_name}",
  "-Dminecraft.launcher.version=${launcher_version}",
  "-cp",
  "${classpath}",
];

export default class Minecraft {
  private static serverToNBT(ip: string, name: string) {
    const startNBTFile =
      "\\00\\00\\09\\00\\07\\73\\65\\72\\76\\65\\72\\73\\0A\\00\\00\\";
    const serversLen = "00\\01";
    const ipHexField = "\\08\\00\\02\\69\\70\\";
    const nameHexField = "\\08\\00\\04\\6E\\61\\6D\\65\\";
    const endNBTFile = "\\00\\00";

    const toByteStr = (num: number) => {
      return num.toString(16).padStart(2, "0");
    };
    const toHexWithLen = (str: string) => {
      return `00\\${toByteStr(str.length)}\\${str
        .split("")
        .map((c) => {
          return toByteStr(c.charCodeAt(0));
        })
        .join("\\")}`;
    };

    const hexParts = [
      startNBTFile,
      serversLen,
      ipHexField,
      toHexWithLen(ip),
      nameHexField,
      toHexWithLen(name),
      endNBTFile,
    ]
      .join("")
      .split("\\")
      .filter((p) => p);

    const buffer = Buffer.alloc(hexParts.length);
    hexParts.forEach((part, i) => {
      return part && (buffer[i] = parseInt(part, 16));
    });

    return "\n" + buffer;
  };

  static async addServer(ip: string, name: string) {
    const userInstanceDataDir = join(GAME_DIR, "home", name);
    const serversBakFile = join(userInstanceDataDir, "servers.dat.bak");
    const serversFile = join(userInstanceDataDir, "servers.dat");

    await tryCatch(
      async () => {
        const content = Minecraft.serverToNBT(ip, name);
        let fileExisting = "";

        await rm(serversBakFile, { force: true, recursive: true });
        await mkdir(userInstanceDataDir, { recursive: true });
        if (await exists(serversFile)) fileExisting = await readFile(serversFile, "utf8");
        if (fileExisting !== content) await writeFile(serversFile, content, "utf8");
      },
      "The server was not added to the Minecraft menu automatically",
      true
    );
  }

  private static mavenPath(name: string) {
    const [group, artifact, version, classifier] = name.split(":");
    if (!group || !artifact || !version) return null;
    const file = `${artifact}-${version}${classifier ? `-${classifier}` : ""}.jar`;
    return `${group.replace(/\./g, "/")}/${artifact}/${version}/${file}`;
  }

  private static ruleAllows(rules?: VersionRule[]) {
    if (!rules) return true;

    let allowed = false;
    for (const rule of rules) {
      if (rule.features) continue;
      if (rule.os?.name && rule.os.name !== "windows") continue;
      if (rule.os?.arch && rule.os.arch !== "x86_64") continue;
      allowed = rule.action === "allow";
    }
    return allowed;
  }

  private static substitute(value: string, tokens: Record<string, string>) {
    return value.replace(/\$\{(\w+)\}/g, (_, key: string) => tokens[key] ?? "");
  }

  private static resolveArgs(list: VersionArgument[], tokens: Record<string, string>) {
    const out: string[] = [];
    for (const item of list) {
      if (typeof item === "string") {
        out.push(Minecraft.substitute(item, tokens));
        continue;
      }
      if (!Minecraft.ruleAllows(item.rules)) continue;
      const values = Array.isArray(item.value) ? item.value : [item.value];
      for (const value of values) out.push(Minecraft.substitute(value, tokens));
    }
    return out;
  }

  private static legacyArgs(raw: string, tokens: Record<string, string>) {
    const filled = raw.replace(/\$\{(\w+)\}/g, (_, key: string) => {
      const value = tokens[key] ?? "";
      return /\s/.test(value) ? `"${value}"` : value;
    });
    return filled.match(/"[^"]*"|\S+/g)?.map(arg => arg.replace(/^"|"$/g, "")) ?? [];
  }

  private static async account() {
    const profiles = JSON.parse(
      await readFile(Tlauncher.PROFILES_FILE, "utf8")
    ) as Profiles;

    const selected = profiles.userSet?.selected;
    const list = profiles.userSet?.list ?? [];
    const entry = list.find(
      acc => acc.username === selected?.username || acc.name === selected?.username
    ) ?? list[0];

    const username = entry?.displayName ?? entry?.name ?? entry?.username ?? selected?.username ?? "";
    if (!username) throwErr("Account not found in TLauncher settings");

    let uuid = entry?.uuid ?? "";
    let token = "0";
    let userType = "legacy";

    if (entry?.type === "minecraft") {
      token = entry.minecraft?.token ?? "0";
      userType = "msa";
      if (!uuid && token !== "0") {
        try {
          const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64").toString());
          uuid = payload.profiles?.mc ?? "";
        } catch { }
      }
    } else if (entry?.type === "ely") {
      token = entry.accessToken ?? "0";
      userType = "mojang";
    }

    if (!uuid) throwErr("Account UUID not found in TLauncher settings");

    return { username, uuid, token, userType };
  }

  private static async javaPath(json: VersionJson) {
    const major = json.javaVersion?.majorVersion ?? 8;
    const fallback = major >= 25
      ? "java-runtime-epsilon"
      : major >= 21
        ? "java-runtime-delta"
        : major >= 16
          ? "java-runtime-beta"
          : "jre-legacy";

    const runtime = json.javaVersion?.component ?? fallback;
    const exe = join(MC_DIR, "jre", runtime, "windows-x64", runtime, "bin", "javaw.exe");
    return await exists(exe) ? exe : join(MC_DIR, "jre", "x64", "bin", "javaw.exe");
  }

  private static async clientJavaArgs() {
    const props = await readFile(Tlauncher.PROPS_FILE, "utf8");
    const javaArgs = props.match(/^minecraft\.javaargs=(.+)$/m)?.[1]?.trim();
    if (javaArgs) return javaArgs.match(/"[^"]*"|\S+/g) ?? [];

    const xmx = props.match(/^minecraft\.xmx=(\d+)$/m)?.[1];
    return xmx ? [`-Xmx${xmx}M`] : [];
  }

  private static winPath(path: string) {
    const parts = MC_DIR.split(sep);
    const driveC = parts.indexOf("drive_c");
    const root = driveC === -1 ? "" : `${parts.slice(driveC + 1).join("\\")}\\`;
    return `C:\\${root}${relative(MC_DIR, path).split(sep).join("\\")}`;
  }

  private static async protonPath() {
    const ll = join(MC_DIR, "LL.sh");
    if (await exists(ll)) {
      const match = (await readFile(ll, "utf8")).match(/"([^"]*\/proton)"\s+run/);
      if (match) return match[1]!;
    }

    const common = join(USER_DIR, ".steam", "steam", "steamapps", "common");
    if (!(await exists(common))) throwErr("Proton not found, reinstall tlauncher");

    for (const dir of await readdir(common)) {
      if (!dir.startsWith("Proton")) continue;

      const proton = join(common, dir, "proton");
      if (await exists(proton)) return proton;
    }

    return throwErr("Proton not found, reinstall tlauncher");
  }

  private static async protonEnv() {
    const id = (await readFile(PFX_FLAG_FILE, "utf8")).trim();
    return {
      ...process.env,
      STEAM_COMPAT_CLIENT_INSTALL_PATH: join(USER_DIR, ".steam", "steam"),
      STEAM_COMPAT_DATA_PATH: join(USER_DIR, "Programs", "proton-legacylauncher", id),
    };
  }

  private static async classpath(json: VersionJson, clientJar: string) {
    const jars = [clientJar];
    const missing: string[] = [];

    for (const lib of json.libraries ?? []) {
      if (!Minecraft.ruleAllows(lib.rules)) continue;
      if (lib.natives) continue;
      const path = lib.downloads?.artifact?.path ?? Minecraft.mavenPath(lib.name);
      if (!path) continue;
      const jar = join(GAME_DIR, "libraries", path);
      if (await exists(jar)) jars.push(jar);
      else missing.push(path);
    }

    if (missing.length) {
      log(`Missing files for "${json.id}" (${missing.length}), launching via TLauncher`, "warning");
      return null;
    }

    return jars;
  }

  private static async logTail(file: string) {
    const content = await readFile(file, "utf8").catch(() => "");
    return content.trim().split("\n").slice(-10).join("\n");
  }

  private static async clientPidsLinux(serverName: string) {
    const suffix = `/home/${serverName}`;
    const pids: number[] = [];

    for (const pid of await readdir("/proc")) {
      if (!/^\d+$/.test(pid)) continue;

      const cwd = await readlink(`/proc/${pid}/cwd`).catch(() => "");
      if (cwd.replace(/\\/g, "/").endsWith(suffix)) {
        pids.push(Number(pid));
        continue;
      }

      const cmdline = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
      if (!cmdline) continue;

      const args = cmdline.split("\0").map(arg => arg.replace(/\\/g, "/"));
      if (args.some(arg => arg.endsWith(suffix))) pids.push(Number(pid));
    }

    return pids;
  }

  private static matchesClient(text: string, serverName: string) {
    const needle = `home\\${serverName}`.toLowerCase();
    const lower = text.toLowerCase().replace(/\//g, "\\");

    let index = lower.indexOf(needle);
    while (index !== -1) {
      const prev = lower[index - 1];
      const next = lower[index + needle.length];
      if (prev === "\\" && (next === undefined || /[\s"']/.test(next))) return true;
      index = lower.indexOf(needle, index + 1);
    }

    return false;
  }

  private static async clientPidsWindows(serverName: string) {
    const output = await new Promise<string>((resolve) => {
      const child = spawn("powershell", [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name='javaw.exe'\" | ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }",
      ], { windowsHide: true });

      let stdout = "";
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.on("error", () => resolve(""));
      child.on("close", () => resolve(stdout));
    });

    const pids: number[] = [];

    for (const line of output.split(/\r?\n/)) {
      const separator = line.indexOf("|");
      if (separator === -1) continue;

      const pid = Number(line.slice(0, separator));
      const command = line.slice(separator + 1);
      if (!pid || !command) continue;

      let running = Minecraft.matchesClient(command, serverName);

      if (!running) {
        const argFile = command.match(/@"([^"]+)"|@([^\s"']+)/);
        const path = argFile?.[1] ?? argFile?.[2];

        if (path) {
          const args = await readFile(path, "utf8").catch(() => "");
          running = Minecraft.matchesClient(args.replace(/\\\\/g, "\\"), serverName);
        }
      }

      if (running) pids.push(pid);
    }

    return pids;
  }

  private static getClientPids(serverName: string) {
    return IS_WIN32
      ? Minecraft.clientPidsWindows(serverName)
      : Minecraft.clientPidsLinux(serverName);
  }

  private static async isClientRunning(serverName: string) {
    return (await Minecraft.getClientPids(serverName)).length > 0;
  }

  static async killClient(serverName: string) {
    const pids = await Minecraft.getClientPids(serverName);
    if (!pids.length) return;

    log(`Closing Minecraft "${serverName}"...`, "info");

    for (const pid of pids) {
      await tryCatch(
        () => process.kill(pid),
        `Failed to close Minecraft "${serverName}"`,
        true
      );
    }
  }

  static async launch(serverName: string, mcVersion: string, onError?: (message: string) => void) {
    return await tryCatch(async () => {
      if (!(await exists(MC_DIR))) throwErr("TLauncher not found, install it first");

      const versionDir = join(VERSIONS_DIR, serverName);
      const jsonFile = join(versionDir, `${serverName}.json`);
      if (!(await exists(jsonFile))) throwErr(`Version "${serverName}" is not installed`);

      const json = JSON.parse(await readFile(jsonFile, "utf8")) as VersionJson;

      let clientJar = "";
      for (const file of [`${json.jar ?? serverName}.jar`, `${serverName}.jar`]) {
        const jar = join(versionDir, file);
        if (await exists(jar)) {
          clientJar = jar;
          break;
        }
      }
      if (!clientJar) return false;

      const gameDir = join(GAME_DIR, "home", serverName);
      const nativesDir = join(versionDir, "natives");
      await mkdir(gameDir, { recursive: true });
      await mkdir(nativesDir, { recursive: true });

      if ((await readdir(nativesDir)).length === 0) return false;

      const classpath = await Minecraft.classpath(json, clientJar);
      if (!classpath) return false;

      const toPath = IS_WIN32 ? (path: string) => path : Minecraft.winPath;
      const account = await Minecraft.account();

      const tokens: Record<string, string> = {
        auth_player_name: account.username,
        auth_uuid: account.uuid,
        auth_access_token: account.token,
        user_type: account.userType,
        user_properties: "{}",
        version_name: json.id ?? serverName,
        version_type: "release",
        game_directory: toPath(gameDir),
        assets_root: toPath(join(GAME_DIR, "assets")),
        assets_index_name: json.assets ?? json.assetIndex?.id ?? "legacy",
        natives_directory: toPath(nativesDir),
        launcher_name: "MultiplayerHub",
        launcher_version: APP_VERSION,
        classpath: classpath.map(toPath).join(";"),
      };

      const jvmArgs = Minecraft.resolveArgs(json.arguments?.jvm ?? DEFAULT_JVM_ARGS, tokens);
      const gameArgs = json.arguments?.game
        ? Minecraft.resolveArgs(json.arguments.game, tokens)
        : Minecraft.legacyArgs(json.minecraftArguments ?? "", tokens);

      const java = await Minecraft.javaPath(json);
      if (!(await exists(java))) return false;

      const javaArgs = await Minecraft.clientJavaArgs();
      const args = [...javaArgs, ...jvmArgs, json.mainClass, ...gameArgs];

      log(`Launching Minecraft ${mcVersion}...`, "info");

      const clientLog = join(APP_DIR, "logs", `client-${serverName}.log`);
      const fd = await open(clientLog, "w");
      const child = IS_WIN32
        ? spawn(java, args, { detached: true, stdio: ["ignore", fd.fd, fd.fd], windowsHide: true })
        : spawn(await Minecraft.protonPath(), ["run", Minecraft.winPath(java), ...args], {
          env: await Minecraft.protonEnv(),
          detached: true,
          stdio: ["ignore", fd.fd, fd.fd],
        });
      await fd.close();
      child.unref();

      let earlyExit: number | null = null;
      const failed = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 15000);
        child.once("error", () => {
          clearTimeout(timer);
          resolve(true);
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          earlyExit = code;
          resolve(code !== 0);
        });
      });

      if (failed) {
        const reason = earlyExit === null ? "" : ` (exit code ${earlyExit})`;
        log(`Minecraft failed to start${reason}`, "warning");
        return false;
      }

      if (onError) {
        child.on("error", (err) => onError(`Failed to start Minecraft: ${err.message}`));
        child.on("exit", async (code) => {
          if (code) onError(`Minecraft exited with code ${code}\n${await Minecraft.logTail(clientLog)}`);
        });
      }

      return true;
    }, "Failed to launch Minecraft");
  }

  static async launchClient(serverName: string, mcVersion: string, onError?: (message: string) => void) {
    await tryCatch(async () => {
      if (await Minecraft.isClientRunning(serverName)) {
        log(`Minecraft "${serverName}" is already running`, "warning");
        return;
      }

      const launched = await Minecraft.launch(serverName, mcVersion, onError);
      if (launched) return;

      log("Launching via TLauncher...", "warning");
      await Tlauncher.chooseVersion(serverName);
      await Tlauncher.open();
    }, "Failed to launch Minecraft", true);
  }
}
