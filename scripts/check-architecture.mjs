import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");
const entry = path.join(root, "app/globals.css");
const raw = fs.readFileSync(entry, "utf8");
const withoutComments = raw.replace(/\/\*[\s\S]*?\*\//g, "").trim();
const imports = withoutComments.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const problems = [];

for (const line of imports) {
  const match = /^@import\s+["'](\.\.\/styles\/[^"']+\.css)["'];$/.exec(line);
  if (!match) {
    problems.push("app/globals.css must contain only relative styles imports: " + line);
    continue;
  }
  if (!fs.existsSync(path.resolve(path.dirname(entry), match[1]))) {
    problems.push("Missing CSS module: " + match[1]);
  }
}

const pureModules = [
  "ledger-operations", "memo-operations", "memo", "utils", "search-index",
  "search-results", "timeline-adaptive", "legacy-timeline-layout", "gear-timeline-layout", "storage-migrate", "constants", "sync-model", "sync-coordinator",
];
function readImports(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
  const imports = [];
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length && ts.isStringLiteral(node.arguments[0])) {
      imports.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}
const normalize = (file, specifier) => specifier.startsWith(".")
  ? "@/" + path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier))
  : specifier;
for (const name of pureModules) {
  const file = "lib/" + name + ".ts";
  for (const specifier of readImports(file)) {
    const target = normalize(file, specifier);
    const forbidden = ["react", "react-dom", "next", "@/lib/storage"].includes(target)
      || ["react/", "react-dom/", "next/", "@/hooks/", "@/components/", "@/features/", "@/app/", "@/lib/storage-"].some(prefix => target.startsWith(prefix));
    if (forbidden && target !== "@/lib/storage-migrate") problems.push(file + " cannot import " + target);
  }
}
const routes = {
  "app/page.tsx": "@/features/workspace/workspace-page",
  "app/calendar/page.tsx": "@/features/calendar/calendar-page",
  "app/memo/page.tsx": "@/features/memo/memo-page",
  "app/search/page.tsx": "@/features/search/search-page",
};
for (const [file, target] of Object.entries(routes)) {
  const expected = 'export { default } from "' + target + '";';
  if (fs.readFileSync(path.join(root, file), "utf8").trim() !== expected) {
    problems.push(file + " must remain a thin route entry to " + target);
  }
}
function walk(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = dir + "/" + entry.name;
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : walk(file);
    return file.endsWith(".ts") || file.endsWith(".tsx") ? [file] : [];
  });
}
for (const file of [...walk("features"), ...walk("components"), ...walk("hooks")]) {
  for (const specifier of readImports(file)) {
    const target = normalize(file, specifier);
    if (target.startsWith("@/app/")) problems.push(file + " cannot import a route: " + target);
    if ((file.startsWith("components/") || file.startsWith("hooks/")) && target.startsWith("@/features/")) {
      problems.push(file + " cannot depend on feature UI: " + target);
    }
  }
}

// Keep exactly one state owner mounted at the app root.
const providerPath = "components/app-data-provider.tsx";
const layout = fs.readFileSync(path.join(root, "app/layout.tsx"), "utf8");
if (!layout.includes("<AppDataProvider>{children}</AppDataProvider>")) {
  problems.push("Root layout must own AppDataProvider");
}
for (const file of [...walk("features"), ...walk("components"), ...walk("hooks")]) {
  if (file === providerPath || file === "hooks/use-app-data.ts") continue;
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isImportSpecifier(node) && (node.propertyName ?? node.name).text === "useAppDataState") {
      problems.push(file + " cannot instantiate app data state");
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

if (problems.length) {
  for (const problem of problems) console.error("Architecture violation:", problem);
  process.exitCode = 1;
} else {
  console.log("Architecture check passed:", imports.length, "CSS modules, thin routes, pure domain, shared UI boundaries and root state owner");
}

