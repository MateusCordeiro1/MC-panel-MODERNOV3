
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const fsp = require('fs').promises;
const axios = require('axios');
const { rimraf } = require('rimraf');
const AdmZip = require('adm-zip');
const https = require('https');
const url = require('url');
const fileUpload = require('express-fileupload');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = 3000;
let scriptProcess = null;
let activeServerDir = null;
const playitExecutableName = 'playit-linux-amd64';

// --- API Keys and URLs ---
const CURSEFORGE_API_KEY = '$2a$10$Q0KBYm2bm71Ongff1foKF.PooI.PZU7n2l7CU48b5iLuBZTgvr0ka';
const CURSEFORGE_API_URL = 'https://api.curseforge.com';
const MODRINTH_API_URL = 'https://api.modrinth.com/v2';
const HANGAR_API_URL = 'https://hangar.papermc.io/api/v1';
const MOJANG_VERSIONS_URL = 'https://launchermeta.mojang.com/mc/game/version_manifest.json';
const PAPER_API_URL = 'https://api.papermc.io/v2/projects/paper';
const PURPUR_API_URL = 'https://api.purpurmc.org/v2/purpur';
const FABRIC_META_URL = 'https://meta.fabricmc.net/v2/versions';
const FORGE_MAVEN_URL = 'https://maven.minecraftforge.net/net/minecraftforge/forge/';
const FORGE_PROMOTIONS_URL = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
const NEOFORGE_API_URL = 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge';
const SPIGOT_BUILDTOOLS_URL = 'https://hub.spigotmc.org/jenkins/job/BuildTools/lastSuccessfulBuild/artifact/target/BuildTools.jar';
const SPIGET_API_URL = 'https://api.spiget.org/v2';

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());
app.use(fileUpload());

// --- Helper Functions ---
const safeJoin = (base, target) => {
    const targetPath = target && target.startsWith('/') ? target.substring(1) : target || '';
    return path.resolve(base, targetPath);
};

const runCommand = (socket, command, args, cwd, eventName = 'creation-status') => {
    return new Promise((resolve, reject) => {
        const proc = spawn(command, args, { cwd, shell: true });
        proc.stdout.on('data', (data) => socket.emit(eventName, data.toString()));
        proc.stderr.on('data', (data) => socket.emit(eventName, data.toString()));
        proc.on('close', (code) => code === 0 ? resolve() : reject(new Error(`Command failed: ${command} ${args.join(' ')}`)));
        proc.on('error', (err) => reject(err));
    });
};

async function downloadFile(url, destPath, socket, eventName = 'creation-status', headers = {}) {
    const fileName = path.basename(destPath);
    socket.emit(eventName, `Downloading ${fileName}...\n`);
    try {
        const response = await axios({ method: 'GET', url, responseType: 'stream', headers });
        const writer = fs.createWriteStream(destPath);
        response.data.pipe(writer);
        return new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', (err) => reject(new Error(`Failed to write file: ${err.message}`)));
        });
    } catch (error) {
        throw new Error(`Failed to download ${fileName}: ${error.message}`);
    }
}

// --- Upload Endpoint ---
app.post('/upload', async (req, res) => {
    try {
        if (!req.files || Object.keys(req.files).length === 0) {
            return res.status(400).send('No files were uploaded.');
        }

        const { serverName, subPath } = req.body;
        if (!serverName) {
            return res.status(400).send('Server name is required.');
        }

        const serverDir = path.join(__dirname, serverName);
        const uploadDir = safeJoin(serverDir, subPath);

        if (!uploadDir.startsWith(serverDir)) { // Prevent traversal
            return res.status(403).send('Access denied.');
        }
        
        await fsp.mkdir(uploadDir, { recursive: true });

        const uploadedFile = req.files.file;
        const uploadPath = path.join(uploadDir, uploadedFile.name);

        await uploadedFile.mv(uploadPath);
        
        res.status(200).send({ message: `File '${uploadedFile.name}' uploaded successfully.` });

    } catch (error) {
        console.error('[FILE UPLOAD ERROR]', error);
        res.status(500).send('Error uploading file: ' + error.message);
    }
});

// --- JDK & Start Script Logic ---
function getJdkPackage(mcVersion) {
    if (!mcVersion) return 'pkgs.jdk17_headless'; // Default
    const parts = mcVersion.split('-')[0].split('.').map(Number);
    if (parts.some(isNaN) || parts.length < 2) return 'pkgs.jdk17_headless'; // Default
    if (parts[0] === 1) { // Minecraft 1.x
        if (parts[1] >= 20) return 'pkgs.jdk21_headless';
        if (parts[1] >= 17) return 'pkgs.jdk17_headless';
        return 'pkgs.jdk8_headless';
    }
    return 'pkgs.jdk21_headless'; // For 2.x or future versions
}

const createStartScript = (javaCommand, jdkPackage, projectRoot) => {
    const absolutePlayitPath = path.resolve(projectRoot, playitExecutableName);
    return `#!/bin/bash\necho "Starting playit.gg tunnel..."\n${absolutePlayitPath} > /dev/null 2>&1 &\nPLAYIT_PID=$!\ntrap 'kill $PLAYIT_PID' EXIT\nsleep 5\necho "Starting Minecraft server..."\nnix-shell -p ${jdkPackage} --run "${javaCommand}"\n`;
};

async function getExistingServers() {
    try {
        const entries = await fsp.readdir(__dirname, { withFileTypes: true });
        return entries.filter(d => d.isDirectory() && !['node_modules', 'public', '.git', '.idx'].includes(d.name) && !d.name.startsWith('.')).map(d => d.name);
    } catch { return []; }
}

// --- Full Server Installers ---
async function installVanilla(serverDir, versionName, ram, socket) {
    const serverJarName = 'server.jar';
    const response = await axios.get(MOJANG_VERSIONS_URL);
    const versionMetaUrl = response.data.versions.find(v => v.id === versionName)?.url;
    if (!versionMetaUrl) throw new Error(`Metadata for Vanilla ${versionName} not found.`);
    const metaResponse = await axios.get(versionMetaUrl);
    await downloadFile(metaResponse.data.downloads.server.url, path.join(serverDir, serverJarName), socket);
    return `java -Xms${ram}G -Xmx${ram}G -jar ${serverJarName} nogui`;
}

async function installPaper(serverDir, versionName, ram, socket) {
    const buildsResponse = await axios.get(`${PAPER_API_URL}/versions/${versionName}/builds`);
    const latestBuild = buildsResponse.data.builds.pop();
    if (!latestBuild) throw new Error(`No builds for Paper ${versionName} found.`);
    const serverJarName = latestBuild.downloads.application.name;
    const downloadUrl = `${PAPER_API_URL}/versions/${versionName}/builds/${latestBuild.build}/downloads/${serverJarName}`;
    await downloadFile(downloadUrl, path.join(serverDir, serverJarName), socket);
    return `java -Xms${ram}G -Xmx${ram}G -jar ${serverJarName} nogui`;
}

async function installPurpur(serverDir, versionName, ram, socket) {
    const serverJarName = `purpur-${versionName}.jar`;
    const downloadUrl = `${PURPUR_API_URL}/${versionName}/latest/download`;
    await downloadFile(downloadUrl, path.join(serverDir, serverJarName), socket);
    return `java -Xms${ram}G -Xmx${ram}G -jar ${serverJarName} nogui`;
}

async function installSpigot(serverDir, versionName, ram, socket) {
    socket.emit('creation-status', '--- Starting Spigot BuildTools ---\nThis will take a while...\n');
    const buildToolsJar = 'BuildTools.jar';
    await downloadFile(SPIGOT_BUILDTOOLS_URL, path.join(serverDir, buildToolsJar), socket);
    const buildJdk = getJdkPackage(versionName);
    socket.emit('creation-status', `Using ${buildJdk} to run BuildTools for version ${versionName}...\n`);
    const command = `nix-shell -p ${buildJdk} pkgs.git --run "java -jar ${buildToolsJar} --rev ${versionName}"`;
    await runCommand(socket, command, [], serverDir);
    const files = await fsp.readdir(serverDir);
    const serverJarName = files.find(f => f.startsWith('spigot-') && f.endsWith('.jar'));
    if (!serverJarName) throw new Error(`BuildTools finished, but the Spigot server JAR could not be found.`);
    return `java -Xms${ram}G -Xmx${ram}G -jar ${serverJarName} nogui`;
}

async function installFabric(serverDir, versionName, ram, socket) {
    socket.emit('creation-status', '--- Starting Fabric Installer ---\n');
    const meta = await axios.get(`${FABRIC_META_URL}/installer`);
    const installerUrl = meta.data[0]?.url;
    if (!installerUrl) throw new Error('Could not fetch Fabric installer URL.');
    const installerJar = 'fabric-installer.jar';
    await downloadFile(installerUrl, path.join(serverDir, installerJar), socket);
    const command = `nix-shell -p ${getJdkPackage(versionName)} --run "java -jar ${installerJar} server -mcversion ${versionName} -downloadMinecraft"`;
    await runCommand(socket, command, [], serverDir);
    const launchJar = 'fabric-server-launch.jar';
    if (!fs.existsSync(path.join(serverDir, launchJar))) throw new Error('Fabric installer did not create launch JAR.');
    return `java -Xms${ram}G -Xmx${ram}G -jar ${launchJar} nogui`;
}

async function installForge(serverDir, versionName, ram, socket) {
    socket.emit('creation-status', '--- Starting Forge Installer ---\n');
    const [mcVersion, forgeVersion] = versionName.split('-');
    if (!mcVersion || !forgeVersion) throw new Error(`Invalid Forge version format: ${versionName}`);
    
    const installerJar = `forge-installer.jar`;
    const installerPath = path.join(serverDir, installerJar);
    const installerUrl = `${FORGE_MAVEN_URL}${mcVersion}-${forgeVersion}/forge-${mcVersion}-${forgeVersion}-installer.jar`;
    
    await downloadFile(installerUrl, installerPath, socket);
    
    const command = `nix-shell -p ${getJdkPackage(mcVersion)} --run "java -jar ${installerJar} --installServer"`;
    await runCommand(socket, command, [], serverDir);
    
    const runScript = fs.readdirSync(serverDir).find(f => f.toLowerCase() === 'run.sh');
    if (runScript) {
        fs.chmodSync(path.join(serverDir, runScript), 0o755);
        const scriptContent = await fsp.readFile(path.join(serverDir, runScript), 'utf-8');
        const modifiedContent = scriptContent.replace('java', `java -Xms${ram}G -Xmx${ram}G`);
        await fsp.writeFile(path.join(serverDir, runScript), modifiedContent);
        return `./${runScript}`;
    }

    const userJvmArgsPath = path.join(serverDir, 'user_jvm_args.txt');
    const unixArgsPath = path.join(serverDir, `libraries/net/minecraftforge/forge/${mcVersion}-${forgeVersion}/unix_args.txt`);

    if (fs.existsSync(userJvmArgsPath) && fs.existsSync(unixArgsPath)) {
        let initialJvmArgs = await fsp.readFile(userJvmArgsPath, 'utf-8');
        initialJvmArgs = initialJvmArgs.replace(/-Xm[sx][0-9]+[gGmMkK]?/g, '').trim();
        await fsp.writeFile(userJvmArgsPath, `-Xms${ram}G -Xmx${ram}G ${initialJvmArgs}`);
        return `java @user_jvm_args.txt @${path.relative(serverDir, unixArgsPath)} nogui`;
    }
    
    throw new Error('Forge installer failed to create a runnable server configuration.');
}

async function installNeoForge(serverDir, versionName, ram, socket) {
    socket.emit('creation-status', '--- Starting NeoForge Installer ---\n');
    
    const mcVersionMatch = versionName.match(/^(\d+\.\d+)/);
    const mcVersion = mcVersionMatch ? mcVersionMatch[0] : null;
    if (!mcVersion) throw new Error(`Could not determine Minecraft version from NeoForge version: ${versionName}`);

    const installerJar = `neoforge-installer.jar`;
    const installerPath = path.join(serverDir, installerJar);
    const installerUrl = `https://maven.neoforged.net/net/neoforged/neoforge/${versionName}/neoforge-${versionName}-installer.jar`;

    await downloadFile(installerUrl, installerPath, socket);
    
    const command = `nix-shell -p ${getJdkPackage(mcVersion)} --run "java -jar ${installerJar} --installServer"`;
    await runCommand(socket, command, [], serverDir);

    const runScriptPath = path.join(serverDir, 'run.sh');
    if (fs.existsSync(runScriptPath)) {
         await fsp.chmod(runScriptPath, 0o755);
         const scriptContent = await fsp.readFile(runScriptPath, 'utf-8');
         const modifiedContent = scriptContent.replace('java', `java -Xms${ram}G -Xmx${ram}G`);
         await fsp.writeFile(runScriptPath, modifiedContent);
         return './run.sh nogui';
    }

    throw new Error('NeoForge installer failed to create a runnable server configuration.');
}

io.on('connection', (socket) => {

    socket.on('get-existing-servers', async () => socket.emit('existing-servers', { servers: await getExistingServers(), activeServer: activeServerDir }));
    
    socket.on('start-script', ({ serverDir }) => {
        if (scriptProcess) return socket.emit('terminal-output', '\n--- A server is already running. ---\n');
        const startScriptPath = path.join(__dirname, serverDir, 'start.sh');
        if (!fs.existsSync(startScriptPath)) return socket.emit('terminal-output', `\n--- FATAL: start.sh not found in ${serverDir} ---\n`);
        
        activeServerDir = serverDir;
        scriptProcess = spawn('bash', [startScriptPath], { cwd: path.join(__dirname, serverDir) });
        io.emit('script-started', serverDir);

        scriptProcess.stdout.on('data', (data) => io.emit('terminal-output', data.toString()));
        scriptProcess.stderr.on('data', (data) => io.emit('terminal-output', data.toString()));

        scriptProcess.on('close', () => {
            io.emit('script-stopped');
            scriptProcess = null;
            activeServerDir = null;
        });
    });

    socket.on('stop-script', () => {
        if (scriptProcess) scriptProcess.kill('SIGINT');
    });
    
    socket.on('terminal-command', (command) => {
        if (scriptProcess) scriptProcess.stdin.write(command + '\n');
    });

    socket.on('delete-server', async (serverName) => {
        try {
            await rimraf(path.join(__dirname, serverName));
            socket.emit('terminal-output', `\n--- Server '${serverName}' deleted successfully ---\n`);
            io.emit('existing-servers', { servers: await getExistingServers(), activeServer: null });
        } catch (error) {
            socket.emit('terminal-output', `\n--- Error deleting server: ${error.message} ---\n`);
        }
    });

    socket.on('get-versions-for-type', async (serverType) => {
        try {
            const fetchers = {
                vanilla: async () => (await axios.get(MOJANG_VERSIONS_URL)).data.versions.map(v => v.id),
                paper: async () => (await axios.get(PAPER_API_URL)).data.versions.reverse(),
                purpur: async () => (await axios.get(PURPUR_API_URL)).data.versions.reverse(),
                spigot: async () => ["1.21", "1.20.6", "1.20.4", "1.20.2", "1.20.1"].map(v => ({ value: v, text: `Build MC ${v}` })),
                forge: async () => {
                    const r = await axios.get(FORGE_PROMOTIONS_URL); const p = r.data.promos; const v = new Set();
                    for (const k in p) { const m = k.split('-')[0], f = p[k]; if (m && f) v.add(`${m}-${f}`); }
                    return Array.from(v).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
                },
                fabric: async () => (await axios.get(`${FABRIC_META_URL}/game`)).data.filter(v => v.stable).map(v => v.version),
                neoforge: async () => {
                    const response = await axios.get(NEOFORGE_API_URL);
                    return response.data.versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
                },
            };
            const versions = await (fetchers[serverType] ? fetchers[serverType]() : Promise.resolve([]));
            socket.emit('version-list', { type: serverType, versions });
        } catch (error) {
             socket.emit('terminal-output', `\n--- ERROR fetching versions for ${serverType}: ${error.message} ---\n`);
             socket.emit('version-list', { type: serverType, versions: [] });
        }
    });

    socket.on('search-modpacks', async ({ source, query }) => {
        try {
            let results = [];
            if (source === 'curseforge') {
                const response = await axios.get(`${CURSEFORGE_API_URL}/v1/mods/search`, {
                    params: { gameId: 432, classId: 4471, searchFilter: query, sortField: 2, sortOrder: 'desc' },
                    headers: { 'x-api-key': CURSEFORGE_API_KEY }
                });
                results = response.data.data.map(mod => ({
                    id: mod.id,
                    source: 'curseforge',
                    icon_url: mod.logo?.url || '',
                    title: mod.name,
                    author: mod.authors?.map(a => a.name).join(', ') || 'Unknown',
                    downloads: mod.downloadCount,
                    description: mod.summary
                }));
            } else if (source === 'modrinth') {
                const response = await axios.get(`${MODRINTH_API_URL}/search`, {
                    params: { query: query, facets: '[["project_type:modpack"]]' }
                });
                results = response.data.hits.map(hit => ({
                    id: hit.project_id,
                    source: 'modrinth',
                    icon_url: hit.icon_url,
                    title: hit.title,
                    author: hit.author,
                    downloads: hit.downloads,
                    description: hit.description
                }));
            }
            socket.emit('modpack-search-results', { results });
        } catch (error) {
            console.error(`[Modpack Search Error - ${source}]`, error.response?.data || error.message);
            socket.emit('modpack-search-results', { error: `Failed to fetch modpacks from ${source}. See console for details.` });
        }
    });
    
// --- Plugin Search (Hybrid: Hangar, Modrinth, Spiget) ---
socket.on('search-plugins', async ({ query, serverName }) => {
    if (!serverName) {
        return socket.emit('plugin-search-results', { error: 'Please select a server to install plugins to.' });
    }
    
    const errors = [];

    const searchHangar = async (q) => {
        try {
            const res = await axios.get(`${HANGAR_API_URL}/projects`, { params: { q, limit: 15, category: 'plugin' }, headers: { 'User-Agent': 'MC-Panel/1.0' } });
            return res.data.result.map(p => ({ id: `${p.namespace.owner}/${p.slug}`, name: p.name, author: p.namespace.owner, downloads: p.stats.downloads, source: 'Hangar', icon_url: p.avatar_url }));
        } catch (e) { console.error("Hangar search failed:", e.message); errors.push('Hangar'); return []; }
    };

    const searchModrinth = async (q) => {
        try {
            const res = await axios.get(`${MODRINTH_API_URL}/search`, { params: { query: q, facets: '[["project_type:plugin"]]', limit: 15 } });
            return res.data.hits.map(p => ({ id: p.project_id, name: p.title, author: p.author, downloads: p.downloads, source: 'Modrinth', icon_url: p.icon_url }));
        } catch (e) { console.error("Modrinth plugin search failed:", e.message); errors.push('Modrinth'); return []; }
    };

    const searchSpiget = async (q) => {
        try {
            const res = await axios.get(`${SPIGET_API_URL}/search/resources/${encodeURIComponent(q)}`, { params: { field: 'name', size: 15 }, headers: { 'User-Agent': 'MC-Panel/1.0' } });
            const resources = res.data || [];
            if (resources.length === 0) return [];

            const authorIds = [...new Set(resources.map(p => p.author.id).filter(id => id))].join(',');
            const authorMap = new Map();
            if (authorIds) {
                try {
                    const authorRes = await axios.get(`${SPIGET_API_URL}/authors/${authorIds}`, { headers: { 'User-Agent': 'MC-Panel/1.0' } });
                    if (authorRes.data) authorRes.data.forEach(a => authorMap.set(a.id, a.name));
                } catch { /* Ignore author fetch errors */ }
            }

            return resources.map(p => ({ id: p.id, name: p.name, author: authorMap.get(p.author.id) || 'Unknown', downloads: p.downloads, source: 'Spiget', icon_url: p.icon.url ? `https://www.spigotmc.org/${p.icon.url}` : null }));
        } catch (e) { console.error("Spiget search failed:", e.message); errors.push('Spiget'); return []; }
    };

    try {
        const [hangarResults, modrinthResults, spigetResults] = await Promise.all([searchHangar(query), searchModrinth(query), searchSpiget(query)]);
        const merged = new Map();
        // Add in order of preference (last one wins)
        modrinthResults.forEach(p => merged.set(p.name.toLowerCase(), p));
        hangarResults.forEach(p => merged.set(p.name.toLowerCase(), p));
        spigetResults.forEach(p => merged.set(p.name.toLowerCase(), p));
        
        const results = Array.from(merged.values()).sort((a, b) => b.downloads - a.downloads);
        socket.emit('plugin-search-results', { results, errors });
    } catch (error) {
        console.error('[Plugin Search Error]', error.message);
        socket.emit('plugin-search-results', { error: 'Failed to fetch plugins. See server console for details.', errors });
    }
});

// --- Spiget Browsing ---
socket.on('get-spigot-categories', async () => {
    try {
        const res = await axios.get(`${SPIGET_API_URL}/categories`, { params: { sort: '-resources' }, headers: { 'User-Agent': 'MC-Panel/1.0' } });
        socket.emit('spigot-categories', { categories: res.data });
    } catch (e) {
        console.error('Failed to fetch Spigot categories:', e.message);
        socket.emit('spigot-categories', { error: 'Failed to fetch Spigot categories.' });
    }
});

socket.on('get-spigot-resources', async ({ sort }) => {
    try {
        const res = await axios.get(`${SPIGET_API_URL}/resources`, { 
            params: { size: 30, sort }, 
            headers: { 'User-Agent': 'MC-Panel/1.0' } 
        });
        const resources = res.data || [];
        if (resources.length === 0) return socket.emit('plugin-search-results', { results: [] });

        const authorIds = [...new Set(resources.map(p => p.author.id).filter(id => id))].join(',');
        const authorMap = new Map();
        if (authorIds) {
            try {
                const authorRes = await axios.get(`${SPIGET_API_URL}/authors/${authorIds}`, { headers: { 'User-Agent': 'MC-Panel/1.0' } });
                if (authorRes.data) authorRes.data.forEach(a => authorMap.set(a.id, a.name));
            } catch (authError) { console.error("Spiget author fetch failed, continuing without them.") }
        }

        const results = resources.map(p => ({ 
            id: p.id, name: p.name, author: authorMap.get(p.author.id) || 'Unknown', downloads: p.downloads, source: 'Spiget', icon_url: p.icon.url ? `https://www.spigotmc.org/${p.icon.url}` : null 
        }));
        socket.emit('plugin-search-results', { results });
    } catch (e) {
        console.error(`Spiget resource fetch failed for sort ${sort}:`, e.message);
        socket.emit('plugin-search-results', { error: 'Failed to fetch plugins from Spiget.' });
    }
});

socket.on('get-spigot-plugins-by-category', async ({ categoryId }) => {
    try {
        const res = await axios.get(`${SPIGET_API_URL}/categories/${categoryId}/resources`, { params: { size: 30, sort: '-downloads' }, headers: { 'User-Agent': 'MC-Panel/1.0' } });
        const resources = res.data || [];
        if (resources.length === 0) return socket.emit('plugin-search-results', { results: [] });

        const authorIds = [...new Set(resources.map(p => p.author.id).filter(id => id))].join(',');
        const authorMap = new Map();
        if (authorIds) {
             try {
                const authorRes = await axios.get(`${SPIGET_API_URL}/authors/${authorIds}`, { headers: { 'User-Agent': 'MC-Panel/1.0' } });
                if (authorRes.data) authorRes.data.forEach(a => authorMap.set(a.id, a.name));
            } catch (authError) { console.error("Spiget author fetch failed, continuing without them.") }
        }

        const results = resources.map(p => ({ 
            id: p.id, name: p.name, author: authorMap.get(p.author.id) || 'Unknown', downloads: p.downloads, source: 'Spiget', icon_url: p.icon.url ? `https://www.spigotmc.org/${p.icon.url}` : null 
        }));
        socket.emit('plugin-search-results', { results });
    } catch (e) {
        console.error(`Spiget category search failed for ${categoryId}:`, e.message);
        socket.emit('plugin-search-results', { error: 'Failed to fetch plugins from Spiget category.' });
    }
});

// --- Plugin Downloader ---
socket.on('download-plugin', async ({ pluginId, serverName, source }) => {
    const sendStatus = (msg) => socket.emit('creation-status', msg);
    try {
        if (!pluginId || !serverName || !source) throw new Error("Plugin ID, Server Name, and Source are required.");

        const pluginsDir = path.join(__dirname, serverName, 'plugins');
        await fsp.mkdir(pluginsDir, { recursive: true });

        if (source === 'Hangar') {
            const [author, slug] = pluginId.split('/');
            const versionsRes = await axios.get(`${HANGAR_API_URL}/projects/${author}/${slug}/versions`, { headers: { 'User-Agent': 'MC-Panel/1.0' } });
            const latestVersion = versionsRes.data.result.find(v => v.platformDependencies.PAPER);
            if (!latestVersion) throw new Error(`No Paper-compatible version found for ${pluginId}`);
            
            const downloadUrl = `${HANGAR_API_URL}/projects/${author}/${slug}/versions/${latestVersion.name}/PAPER/download`;
            const fileName = `${slug}.jar`;
            const destPath = path.join(pluginsDir, fileName);

            sendStatus(`\nDownloading ${fileName} from Hangar...\n`);
            await downloadFile(downloadUrl, destPath, socket, 'creation-status', { 'User-Agent': 'MC-Panel/1.0' });
            sendStatus(`SUCCESS: Plugin '${fileName}' downloaded to '${serverName}/plugins'.\n`);

        } else if (source === 'Modrinth') {
            const versionsRes = await axios.get(`${MODRINTH_API_URL}/project/${pluginId}/version`);
            const compatibleVersion = versionsRes.data.find(v => 
                (v.loaders.includes('paper') || v.loaders.includes('spigot') || v.loaders.includes('purpur')) && v.version_type === 'release'
            );
            if (!compatibleVersion) throw new Error(`No compatible Paper/Spigot/Purpur release version found for this plugin on Modrinth.`);

            const primaryFile = compatibleVersion.files.find(f => f.primary);
            if (!primaryFile) throw new Error(`Could not find a primary file for the plugin version.`);

            const downloadUrl = primaryFile.url;
            const fileName = primaryFile.filename;
            const destPath = path.join(pluginsDir, fileName);

            sendStatus(`\nDownloading ${fileName} from Modrinth...\n`);
            await downloadFile(downloadUrl, destPath, socket, 'creation-status');
            sendStatus(`SUCCESS: Plugin '${fileName}' downloaded to '${serverName}/plugins'.\n`);
        
        } else if (source === 'Spiget') {
            const spigetHeaders = { 'User-Agent': 'MC-Panel/1.0' };
            const detailsRes = await axios.get(`${SPIGET_API_URL}/resources/${pluginId}`, { headers: spigetHeaders });
            const fileName = (detailsRes.data.name.replace(/[^a-zA-Z0-9_\-\.]/g, '-') || pluginId) + '.jar';
            const destPath = path.join(pluginsDir, fileName);
            
            sendStatus(`\nDownloading ${fileName} from Spiget...\n`);
            
            await new Promise((resolve, reject) => {
                https.get(`${SPIGET_API_URL}/resources/${pluginId}/download`, { headers: spigetHeaders }, (res) => {
                    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                        const finalUrl = new URL(res.headers.location, SPIGET_API_URL).href;
                        https.get(finalUrl, { headers: spigetHeaders }, (redirectRes) => {
                             const writer = fs.createWriteStream(destPath);
                             redirectRes.pipe(writer);
                             writer.on('finish', resolve).on('error', reject);
                        }).on('error', reject);
                    } else if (res.statusCode === 200) {
                         const writer = fs.createWriteStream(destPath);
                         res.pipe(writer);
                         writer.on('finish', resolve).on('error', reject);
                    } else {
                         reject(new Error(`Spiget download failed with status ${res.statusCode}`));
                    }
                }).on('error', reject);
            });
            sendStatus(`SUCCESS: Plugin '${fileName}' downloaded to '${serverName}/plugins'.\n`);
        } else {
             throw new Error(`Unsupported plugin source: ${source}`);
        }
    } catch (error) {
         console.error('[DOWNLOAD-PLUGIN] FATAL ERROR:', error.stack || error.message);
         sendStatus(`\n--- PLUGIN DOWNLOAD FAILED ---\n${error.message}\n`);
    }
});


    // --- File Manager ---
    socket.on('list-files', async ({ serverName, subPath }) => {
        try {
            const serverDir = path.join(__dirname, serverName);
            const requestedPath = safeJoin(serverDir, subPath);
            
            if (!requestedPath.startsWith(serverDir)) { // Prevent directory traversal
                throw new Error('Access denied.');
            }

            const entries = await fsp.readdir(requestedPath, { withFileTypes: true });
            const files = entries.map(e => ({ name: e.name, isDirectory: e.isDirectory() }));
            socket.emit('file-list', { files, path: subPath || '/' });
        } catch (error) {
            socket.emit('file-manager-error', { error: error.message });
        }
    });

    socket.on('read-file', async ({ serverName, filePath }) => {
        try {
            const serverDir = path.join(__dirname, serverName);
            const requestedPath = safeJoin(serverDir, filePath);
            if (!requestedPath.startsWith(serverDir)) throw new Error('Access denied.');
            
            const content = await fsp.readFile(requestedPath, 'utf-8');
            socket.emit('file-content', { content, path: filePath });
        } catch (error) {
            socket.emit('file-manager-error', { error: `Could not read file: ${error.message}` });
        }
    });

    socket.on('write-file', async ({ serverName, filePath, content }) => {
        try {
            const serverDir = path.join(__dirname, serverName);
            const requestedPath = safeJoin(serverDir, filePath);
            if (!requestedPath.startsWith(serverDir)) throw new Error('Access denied.');

            await fsp.writeFile(requestedPath, content, 'utf-8');
            socket.emit('file-manager-success', { message: `File '${path.basename(filePath)}' saved successfully.` });
        } catch (error) {
            socket.emit('file-manager-error', { error: `Could not save file: ${error.message}` });
        }
    });

    socket.on('delete-file', async ({ serverName, filePath }) => {
        try {
            const serverDir = path.join(__dirname, serverName);
            const requestedPath = safeJoin(serverDir, filePath);
            if (!requestedPath.startsWith(serverDir)) throw new Error('Access denied.');

            await rimraf(requestedPath);
            socket.emit('file-manager-success', { message: `'${path.basename(filePath)}' deleted successfully.` });
        } catch (error) {
            socket.emit('file-manager-error', { error: `Could not delete: ${error.message}` });
        }
    });
    
    socket.on('create-folder', async ({ serverName, folderPath }) => {
        try {
            const serverDir = path.join(__dirname, serverName);
            const newFolderPath = safeJoin(serverDir, folderPath);
            if (!newFolderPath.startsWith(serverDir)) throw new Error('Access denied.');
            await fsp.mkdir(newFolderPath, { recursive: true });
            socket.emit('file-manager-success', { message: `Folder '${path.basename(folderPath)}' created.` });
        } catch (error) {
            socket.emit('file-manager-error', { error: `Could not create folder: ${error.message}` });
        }
    });

    socket.on('rename-item', async ({ serverName, oldPath, newName }) => {
        try {
            const serverDir = path.join(__dirname, serverName);
            const oldItemPath = safeJoin(serverDir, oldPath);
            const newItemPath = path.join(path.dirname(oldItemPath), newName);

            if (!oldItemPath.startsWith(serverDir) || !newItemPath.startsWith(serverDir)) {
                 throw new Error('Access denied.');
            }
            
            await fsp.rename(oldItemPath, newItemPath);
            socket.emit('file-manager-success', { message: `Renamed to '${newName}'.` });
        } catch (error) {
            socket.emit('file-manager-error', { error: `Could not rename: ${error.message}` });
        }
    });
    
    socket.on('zip-items', async ({ serverName, items, zipFileName, destinationPath }) => {
        try {
            const serverDir = path.join(__dirname, serverName);
            const destDir = safeJoin(serverDir, destinationPath);
            if (!destDir.startsWith(serverDir)) throw new Error('Access denied.');

            const zip = new AdmZip();
            for (const item of items) {
                const itemPath = safeJoin(serverDir, item.path);
                 if (!itemPath.startsWith(serverDir)) {
                    console.warn(`Skipping zipping of '${item.path}' due to access restrictions.`);
                    continue;
                 }
                 const stat = await fsp.stat(itemPath);
                if (stat.isDirectory()) {
                    zip.addLocalFolder(itemPath, path.basename(itemPath));
                } else {
                    zip.addLocalFile(itemPath);
                }
            }
            const zipOutputPath = path.join(destDir, zipFileName);
            zip.writeZip(zipOutputPath);

            socket.emit('file-manager-success', { message: `Archive '${zipFileName}' created.` });
        } catch (error) {
             console.error('[ZIP ERROR]', error);
            socket.emit('file-manager-error', { error: `Could not create zip: ${error.message}` });
        }
    });

    socket.on('extract-zip', async ({ serverName, zipFilePath }) => {
        try {
            const serverDir = path.join(__dirname, serverName);
            const filePath = safeJoin(serverDir, zipFilePath);
            if (!filePath.startsWith(serverDir) || !filePath.endsWith('.zip')) {
                throw new Error('Invalid file or access denied.');
            }
            
            const zip = new AdmZip(filePath);
            zip.extractAllTo(path.dirname(filePath), /*overwrite*/ true);

            socket.emit('file-manager-success', { message: `Extracted '${path.basename(zipFilePath)}'.` });
        } catch (error) {
            socket.emit('file-manager-error', { error: `Could not extract zip: ${error.message}` });
        }
    });

    // --- Generic Server Creation ---
    socket.on('create-generic-server', async ({ serverName, versionName, serverType, ram }) => {
        const serverDir = path.join(__dirname, serverName);
        const sendStatus = (msg) => socket.emit('creation-status', msg);
        try {
            if (!serverName || !versionName || !serverType) throw new Error("Server Name, Type, and Version are required.");

            sendStatus(`Creating '${serverName}'\nType: ${serverType}, Version: ${versionName}\n`);
            await rimraf(serverDir);
            await fsp.mkdir(serverDir, { recursive: true });

            const installers = {
                vanilla: installVanilla, paper: installPaper, purpur: installPurpur,
                spigot: installSpigot, fabric: installFabric, forge: installForge,
                neoforge: installNeoForge
            };
            if (!installers[serverType]) throw new Error(`Unknown server type: ${serverType}`);
            const javaCommand = await installers[serverType](serverDir, versionName, ram || '2', socket);

            await fsp.writeFile(path.join(serverDir, 'eula.txt'), 'eula=true\n');
            const jdkPackage = getJdkPackage(versionName);
            const startScript = createStartScript(javaCommand, jdkPackage, __dirname);
            await fsp.writeFile(path.join(serverDir, 'start.sh'), startScript, { mode: 0o755 });

            sendStatus(`\nSUCCESS: Server '${serverName}' created!`);
            io.emit('existing-servers', { servers: await getExistingServers(), activeServer: activeServerDir });
        } catch (error) {
            console.error('[CREATE-GENERIC] FATAL ERROR:', error);
            sendStatus(`\n--- FATAL ERROR ---\n${error.message}\n`);
            await rimraf(serverDir).catch(e => console.error('Cleanup failed:', e));
        }
    });

    socket.on('create-modpack-server', async (data) => {
        const { serverName, projectId, source, ram } = data;
        const serverDir = path.join(__dirname, serverName);
        const sendStatus = (msg) => socket.emit('creation-status', msg);

        try {
            if (!source) throw new Error(`Modpack source is invalid or undefined.`);
            
            sendStatus(`\nStarting ${source} modpack installation for '${serverName}'...\n`);
            await rimraf(serverDir);
            await fsp.mkdir(serverDir, { recursive: true });

            let javaCommand, mcVersion;
            const ramAlloc = ram || '4';

            if (source === 'curseforge') {
                const filesRes = await axios.get(`${CURSEFORGE_API_URL}/v1/mods/${projectId}/files`, {
                    headers: { 'x-api-key': CURSEFORGE_API_KEY },
                    params: { pageSize: 200 }
                });

                const serverPacks = filesRes.data.data.filter(f => f.serverPackFileId != null);
                const latestFile = serverPacks.sort((a, b) => new Date(b.fileDate) - new Date(a.fileDate))[0];
                if (!latestFile?.serverPackFileId) throw new Error('No compatible server pack found for this modpack.');

                const dlRes = await axios.get(`${CURSEFORGE_API_URL}/v1/mods/${projectId}/files/${latestFile.serverPackFileId}/download-url`, { headers: { 'x-api-key': CURSEFORGE_API_KEY } });
                if (!dlRes.data.data) throw new Error('Could not get server pack download URL.');

                const packPath = path.join(serverDir, latestFile.fileName);
                await downloadFile(dlRes.data.data, packPath, socket);
                
                const zip = new AdmZip(packPath);
                zip.extractAllTo(serverDir, true);
                await fsp.unlink(packPath);

                const manifestRes = await axios.get(`${CURSEFORGE_API_URL}/v1/mods/${projectId}/files/${latestFile.id}`, { headers: { 'x-api-key': CURSEFORGE_API_KEY } });
                mcVersion = manifestRes.data.data.gameVersions.find(v => !v.includes('-'));
                
                const filesInDir = await fsp.readdir(serverDir);
                const userJvmArgsFile = filesInDir.find(f => f.toLowerCase() === 'user_jvm_args.txt');
                
                const scriptPriority = ['run.sh', 'start.sh', 'startserver.sh', 'serverstart.sh'];
                let startScriptFile = scriptPriority.map(name => filesInDir.find(f => f.toLowerCase() === name)).find(f => f) || filesInDir.find(f => f.toLowerCase().endsWith('.sh'));

                if (!startScriptFile) throw new Error('Could not find a runnable start script (.sh) in the server pack.');
                
                const startScriptPath = path.join(serverDir, startScriptFile);
                await fsp.chmod(startScriptPath, 0o755);

                if (userJvmArgsFile) {
                    sendStatus('Found user_jvm_args.txt, setting RAM...\n');
                    const userJvmArgsPath = path.join(serverDir, userJvmArgsFile);
                    let argsContent = await fsp.readFile(userJvmArgsPath, 'utf-8');
                    argsContent = argsContent.replace(/-Xm[sx][^\s]+/g, '').replace(/\s{2,}/g, ' ').trim();
                    const newArgs = `-Xms${ramAlloc}G -Xmx${ramAlloc}G ${argsContent}`;
                    await fsp.writeFile(userJvmArgsPath, newArgs);
                } else {
                    sendStatus('No user_jvm_args.txt found. Modifying start script directly for RAM...\n');
                    let scriptContent = await fsp.readFile(startScriptPath, 'utf-8');
                    scriptContent = scriptContent.replace(/-Xm[sx][^\s]+/g, `-Xms${ramAlloc}G -Xmx${ramAlloc}G`);
                    await fsp.writeFile(startScriptPath, scriptContent);
                }
                javaCommand = `./${startScriptFile}`;

            } else { // Modrinth Logic
                const versions = await axios.get(`${MODRINTH_API_URL}/project/${projectId}/version`);
                const packFile = versions.data.find(v => v.loaders.includes('fabric') || v.loaders.includes('forge') || v.loaders.includes('quilt') || v.loaders.includes('neoforge'))?.files.find(f => f.filename.endsWith('.mrpack'));
                if (!packFile) throw new Error('.mrpack server file not found.');
                const packPath = path.join(serverDir, packFile.filename);
                await downloadFile(packFile.url, packPath, socket);
                const zip = new AdmZip(packPath);
                const manifest = JSON.parse(zip.getEntry('modrinth.index.json').getData().toString('utf8'));
                for (const file of manifest.files) {
                    const dest = path.join(serverDir, file.path);
                    await fsp.mkdir(path.dirname(dest), { recursive: true });
                    await downloadFile(file.downloads[0], dest, socket);
                }
                await fsp.unlink(packPath);
                mcVersion = manifest.dependencies.minecraft;

                if (manifest.dependencies.neoforge) {
                     javaCommand = await installNeoForge(serverDir, manifest.dependencies.neoforge, ramAlloc, socket);
                } else if (manifest.dependencies['fabric-loader']) {
                    javaCommand = await installFabric(serverDir, mcVersion, ramAlloc, socket);
                } else if (manifest.dependencies.forge) {
                    javaCommand = await installForge(serverDir, `${mcVersion}-${manifest.dependencies.forge}`, ramAlloc, socket);
                } else {
                    const filesInDir = await fsp.readdir(serverDir);
                    const fabricJar = filesInDir.find(f => f.startsWith('fabric-server-launch'));
                    if (fabricJar) javaCommand = `java -Xms${ramAlloc}G -Xmx${ramAlloc}G -jar ${fabricJar} nogui`;
                    else throw new Error('Could not determine mod loader for Modrinth pack.');
                }
            }
            
            if (!javaCommand || !mcVersion) throw new Error('Failed to determine Minecraft version or Java command for the modpack.');

            await fsp.writeFile(path.join(serverDir, 'eula.txt'), 'eula=true\n');
            const jdkPackage = getJdkPackage(mcVersion);
            const startScript = createStartScript(javaCommand, jdkPackage, __dirname);
            await fsp.writeFile(path.join(serverDir, 'start.sh'), startScript, { mode: 0o755 });

            sendStatus(`\nSUCCESS: Server '${serverName}' created!\n`);
            io.emit('existing-servers', { servers: await getExistingServers(), activeServer: null });

        } catch (error) {
            console.error(`[CREATE-MODPACK] FATAL ERROR:`, error.stack);
            sendStatus(`\n--- FATAL ERROR ---\n${error.message}\nCheck server logs for details.\n`);
            await rimraf(serverDir).catch(e => console.error('Cleanup failed:', e));
        }
    });
    
    socket.on('disconnect', () => console.log('Client disconnected'));
});

server.listen(PORT, () => {
  console.log(`Control Panel started on http://localhost:${PORT}`);
});
