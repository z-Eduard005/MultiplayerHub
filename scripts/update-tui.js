const fs = require("fs");
const https = require("https");
const { execSync } = require("child_process");

https.get("https://registry.npmjs.org/@z-eduard005/tui-lib", (res) => {
  let data = "";
  res.on("data", (chunk) => (data += chunk));
  res.on("end", () => {
    try {
      const json = JSON.parse(data);
      const latest = json["dist-tags"].latest;
      console.log(`Latest tui-lib version: ${latest}`);

      const pkgPath = "./package.json";
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      pkg.dependencies["@z-eduard005/tui-lib"] = `^${latest}`;
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
      console.log("Updated package.json");

      console.log("Running npm install...");
      execSync("npm install", { stdio: "inherit" });
      console.log("Done!");
    } catch (e) {
      console.error("Error:", e);
      process.exit(1);
    }
  });
}).on("error", (e) => {
  console.error("Fetch error:", e);
  process.exit(1);
});
