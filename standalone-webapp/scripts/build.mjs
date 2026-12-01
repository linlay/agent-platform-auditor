import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const desktop = path.resolve(process.env.DESKTOP_REPO || path.join(root, '../../zenmind-desktop'));
const contract = path.join(desktop, 'contracts/webapp');
const require = createRequire(import.meta.url);
const { webappManifestSchema } = await import(pathToFileURL(path.join(contract, 'webapp-manifest-validator.mjs')));
const { validateWebappArchiveLayout, validateWebappPackageDirectory } =
  require(path.join(desktop, 'src/main/modules/webs/webapps/package-validation.js'));

const flags = process.argv.slice(2);
let sso;
if (flags.length) {
  if (flags.length !== 2 || flags[0] !== '--sso' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(flags[1])) {
    throw new Error('用法：npm run build [-- --sso <OIDC providerRef>]');
  }
  sso = flags[1];
}

const manifest = webappManifestSchema.parse(JSON.parse(await readFile(path.join(root, 'webapp.json'), 'utf8')));
const output = path.join(root, 'dist');
await mkdir(output, { recursive: true });
const temporary = await mkdtemp(path.join(output, 'build-'));
const desktopRoot = path.join(temporary, manifest.id);
const websiteRoot = path.join(temporary, 'website');
const release = manifest.key + '-' + manifest.version;
const cli = process.env.PLATFORM_CLI || 'agent-platform';
const runCLI = (...args) => execFileSync(cli, args, { cwd: temporary, stdio: 'inherit' });

try {
  for (const directory of [desktopRoot, websiteRoot]) {
    await mkdir(directory);
    for (const name of ['frontend', 'backend']) await cp(path.join(root, name), path.join(directory, name), { recursive: true });
    await cp(path.join(contract, 'bridge.mjs'), path.join(directory, 'backend/bridge.mjs'));
  }
  for (const name of ['agents', 'skills-center', 'connectors-center']) {
    const resource = path.join(root, 'platform', name);
    await cp(resource, path.join(desktopRoot, name), { recursive: true });
    await cp(resource, path.join(websiteRoot, 'platform', name), { recursive: true });
  }
  await cp(path.join(root, 'platform/configs'), path.join(websiteRoot, 'platform/configs'), { recursive: true });
  if (!sso) {
    for (const name of ['models/auditor-model.yml', 'providers/local-demo.yml']) {
      const target = path.join(websiteRoot, 'platform/registries', name);
      await mkdir(path.dirname(target), { recursive: true });
      await cp(path.join(root, 'platform/registries', name), target);
    }
  }
  const writeManifest = (dir, value) => writeFile(path.join(dir, 'webapp.json'), JSON.stringify(value, null, 2) + '\n');
  await writeManifest(desktopRoot, manifest);
  await writeManifest(websiteRoot, sso ? webappManifestSchema.parse({
    ...manifest, authentication: { mode: 'sso', protocol: 'oidc', providerRef: sso }
  }) : manifest);
  await cp(path.join(root, 'AGENTS.md'), path.join(websiteRoot, 'AGENTS.md'));

  const { files } = validateWebappPackageDirectory(desktopRoot, manifest);
  const desktopArchive = path.join(temporary, release + '-desktop.zip');
  execFileSync('zip', ['-q', '-X', desktopArchive, ...files.map(file => manifest.id + '/' + file.relativePath)], { cwd: temporary });
  execFileSync('unzip', ['-tq', desktopArchive], { stdio: 'inherit' });
  const entries = execFileSync('unzip', ['-Z1', desktopArchive], { encoding: 'utf8' }).trim().split('\n');
  validateWebappArchiveLayout(entries, /^webapp-[a-f0-9]{16}$/u);

  const websiteArchive = path.join(temporary, release + (sso ? '-website-sso.zip' : '-website.zip'));
  runCLI('webapp', 'check', '--source', websiteRoot);
  runCLI('webapp', 'pack', '--source', websiteRoot, '--output', websiteArchive);
  runCLI('webapp', 'check', '--source', websiteArchive);

  for (const archive of [desktopArchive, websiteArchive]) {
    const published = path.join(output, path.basename(archive));
    await rename(archive, published);
    console.log(published);
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
