
document.addEventListener('DOMContentLoaded', () => {
    const socket = io();

    // --- UTILITY FUNCTIONS ---
    const showToast = (message, type = 'info') => {
        const toastContainer = document.getElementById('toast-container');
        if (!toastContainer) {
            const container = document.createElement('div');
            container.id = 'toast-container';
            document.body.appendChild(container);
        }
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        document.getElementById('toast-container').appendChild(toast);
        setTimeout(() => toast.remove(), 5000);
    };

    // --- CUSTOM ELEMENTS ---

    class SideBar extends HTMLElement {
        constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this.shadowRoot.innerHTML = `
                <style>
                    :host {
                        display: flex;
                        flex-direction: column;
                        width: 240px;
                        background-color: var(--bg-medium);
                        padding: 1.5rem;
                        border-right: 1px solid var(--border-color);
                        transition: width 0.3s ease;
                    }
                    .nav-header { padding: 0 0.5rem; margin-bottom: 2rem; }
                    h1 { font-size: 1.8rem; font-weight: 700; color: var(--accent-blue); text-align: center; }
                    nav ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 0.75rem; }
                    a {
                        color: var(--text-secondary);
                        text-decoration: none;
                        padding: 0.8rem 1rem;
                        border-radius: 8px;
                        transition: background-color 0.2s, color 0.2s;
                        display: flex;
                        align-items: center;
                        gap: 1rem;
                        font-weight: 500;
                    }
                    a:hover { background-color: var(--bg-light); color: var(--text-primary); }
                    a.active { background-color: var(--accent-blue); color: #fff; }
                </style>
                <div class="nav-header"><h1>MC Panel</h1></div>
                <nav><ul>
                    <li><a href="#servers" id="nav-servers">Servers</a></li>
                    <li><a href="#create" id="nav-create">Create Server</a></li>
                    <li><a href="#modpacks" id="nav-modpacks">Install Modpacks</a></li>
                    <li><a href="#plugins" id="nav-plugins">Plugins</a></li>
                    <li><a href="#files" id="nav-files">File Manager</a></li>
                    <li><a href="#logs" id="nav-logs">Console Logs</a></li>
                </ul></nav>
            `;
        }

        connectedCallback() {
            this.shadowRoot.querySelectorAll('a').forEach(link => {
                link.addEventListener('click', (e) => {
                    e.preventDefault();
                    window.location.hash = link.getAttribute('href');
                });
            });
        }

        updateActiveLink(hash) {
            this.shadowRoot.querySelectorAll('a').forEach(link => {
                link.classList.toggle('active', link.getAttribute('href') === hash);
            });
        }
    }

    class ServerControls extends HTMLElement {
         constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this.shadowRoot.innerHTML = `
                <style>
                    :host { display: block; }
                    .controls-card { background-color: var(--bg-medium); border-radius: 12px; padding: 1.5rem; display: flex; justify-content: space-between; align-items: center; }
                    .status-display { font-size: 1.1rem; display: flex; align-items: center; gap: 10px; color: var(--text-secondary); }
                    .status-indicator { width: 15px; height: 15px; border-radius: 50%; background-color: var(--accent-red); box-shadow: 0 0 8px rgba(0,0,0,0.5); }
                    .status-indicator.running { background-color: var(--accent-green); }
                    .actions { display: flex; gap: 1rem; }
                    .btn { padding: 0.75rem 1.25rem; border: none; border-radius: 8px; cursor: pointer; font-size: 0.95rem; font-weight: 500; transition: all 0.2s; display: inline-flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 5px var(--shadow-color-dark); text-decoration: none; color: #fff; }
                    .btn-danger { background-color: var(--accent-red); }
                    .btn:disabled { background-color: var(--bg-dark); cursor: not-allowed; }
                </style>
                <div class="controls-card">
                    <div class="status-display">
                        <div id="status-indicator" class="status-indicator"></div>
                        <span id="active-server-name">No server is running</span>
                    </div>
                    <div class="actions"><button id="stop-btn" class="btn btn-danger" disabled>Stop Server</button></div>
                </div>
            `;
        }

        connectedCallback() {
            this.stopBtn = this.shadowRoot.getElementById('stop-btn');
            this.statusIndicator = this.shadowRoot.getElementById('status-indicator');
            this.activeServerName = this.shadowRoot.getElementById('active-server-name');

            this.stopBtn.addEventListener('click', () => socket.emit('stop-script'));
            socket.on('script-started', (serverDir) => this.updateStatus(true, serverDir));
            socket.on('script-stopped', () => this.updateStatus(false));
            socket.on('existing-servers', ({ activeServer }) => this.updateStatus(!!activeServer, activeServer));
        }

        updateStatus(isRunning, serverName = 'No server is running') {
            this.statusIndicator.classList.toggle('running', isRunning);
            this.activeServerName.textContent = isRunning ? `Running: ${serverName}` : 'No server is running';
            this.stopBtn.disabled = !isRunning;
        }
    }

    class ServerList extends HTMLElement {
        constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this.shadowRoot.innerHTML = `
                <style>
                    :host { display: block; }
                    h2 { font-size: 1.75rem; font-weight: 500; color: var(--text-primary); padding-bottom: 0.5rem; border-bottom: 1px solid var(--border-color); margin-bottom: 1.5rem; }
                    .list-container { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 1.5rem; }
                    .server-card { background-color: var(--bg-medium); border-radius: 12px; padding: 1.5rem; border: 1px solid var(--border-color); box-shadow: 0 4px 12px var(--shadow-color-dark); transition: all 0.2s; display: flex; flex-direction: column; gap: 1rem; }
                    .server-card:hover { transform: translateY(-4px); box-shadow: 0 8px 20px var(--shadow-color-dark); }
                    .server-name { font-size: 1.3rem; font-weight: 500; color: var(--text-primary); }
                    .card-actions { display: flex; gap: 0.75rem; margin-top: auto; }
                    .btn { padding: 0.5rem 1rem; border: none; border-radius: 6px; cursor: pointer; font-size: 0.9rem; font-weight: 500; transition: all 0.2s; display: inline-flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 4px var(--shadow-color-dark); text-decoration: none; color: #fff; flex-grow: 1; }
                    .btn-success { background-color: var(--accent-green); }
                    .btn-danger { background-color: var(--accent-red); }
                </style>
                <section><h2>Available Servers</h2><div id="server-list-container" class="list-container"></div></section>
            `;
        }

        connectedCallback() {
            this.container = this.shadowRoot.getElementById('server-list-container');
            socket.on('existing-servers', ({ servers }) => this.render(servers));
        }

        render(servers) {
            this.container.innerHTML = '';
            if (!servers || servers.length === 0) {
                this.container.innerHTML = '<p>No servers found. Create one to get started!</p>';
                return;
            }
            servers.forEach(serverName => {
                const card = document.createElement('div');
                card.className = 'server-card';
                card.innerHTML = `<div class="server-name">${serverName}</div><div class="card-actions"><button class="btn btn-success start-btn">Start</button><button class="btn btn-danger delete-btn">Delete</button></div>`;
                card.querySelector('.start-btn').addEventListener('click', () => socket.emit('start-script', { serverDir: serverName }));
                card.querySelector('.delete-btn').addEventListener('click', () => {
                    if (confirm(`Are you sure you want to delete '${serverName}'? This cannot be undone.`)) {
                        socket.emit('delete-server', serverName);
                    }
                });
                this.container.appendChild(card);
            });
        }
    }
    
    class CreateServerForm extends HTMLElement { 
        constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this.shadowRoot.innerHTML = `
                <style>
                    :host { display: block; }
                    h2 { font-size: 1.75rem; font-weight: 500; color: var(--text-primary); padding-bottom: 0.5rem; border-bottom: 1px solid var(--border-color); margin-bottom: 1.5rem; }
                    .form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 1.5rem; }
                    .form-group { display: flex; flex-direction: column; gap: 0.5rem; }
                    label { font-weight: 500; color: var(--text-secondary); }
                    input, select { width: 100%; padding: 0.75rem; background-color: var(--bg-light); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 6px; font-size: 1rem; }
                    .btn { padding: 0.75rem 1.25rem; border: none; border-radius: 8px; cursor: pointer; font-size: 0.95rem; font-weight: 500; transition: all 0.2s; display: inline-flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 5px var(--shadow-color-dark); text-decoration: none; color: #fff; }
                    .btn-primary { background-color: var(--accent-blue); grid-column: 1 / -1; margin-top: 1rem; }
                </style>
                <section><h2>Create New Server</h2><form id="create-form"><div class="form-grid">
                    <div class="form-group"><label for="server-name">Server Name</label><input type="text" id="server-name" placeholder="e.g., MySurvival" required></div>
                    <div class="form-group"><label for="server-type">Server Type</label><select id="server-type" required><option value="" disabled selected>Choose type...</option><option value="vanilla">Vanilla</option><option value="paper">Paper</option><option value="purpur">Purpur</option><option value="spigot">Spigot</option><option value="fabric">Fabric</option><option value="forge">Forge</option><option value="neoforge">NeoForge</option></select></div>
                    <div class="form-group"><label for="version-name">Version</label><select id="version-name" required><option value="">Select server type first</option></select></div>
                    <div class="form-group"><label for="ram-amount">RAM (GB)</label><input type="number" id="ram-amount" value="2" min="1" required></div>
                </div><button type="submit" class="btn btn-primary">Create Server</button></form></section>
            `;
        }
        connectedCallback() {
            const form = this.shadowRoot.getElementById('create-form');
            const serverTypeSelect = this.shadowRoot.getElementById('server-type');
            const versionNameSelect = this.shadowRoot.getElementById('version-name');
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                socket.emit('create-generic-server', { serverName: this.shadowRoot.getElementById('server-name').value, serverType: serverTypeSelect.value, versionName: versionNameSelect.value, ram: this.shadowRoot.getElementById('ram-amount').value });
            });
            serverTypeSelect.addEventListener('change', (e) => {
                versionNameSelect.innerHTML = '<option>Loading...</option>';
                socket.emit('get-versions-for-type', e.target.value);
            });
            socket.on('version-list', ({ type, versions }) => {
                if (serverTypeSelect.value !== type) return;
                versionNameSelect.innerHTML = '';
                versions.forEach(v => { const o = document.createElement('option'); o.value = typeof v==='object'?v.value:v; o.textContent=typeof v==='object'?v.text:v; versionNameSelect.appendChild(o); });
            });
        }
    }
    
    class ServerLogs extends HTMLElement {
        constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this.shadowRoot.innerHTML = `
                <style>
                    :host { display: block; }
                    h2 { font-size: 1.75rem; font-weight: 500; color: var(--text-primary); padding-bottom: 0.5rem; border-bottom: 1px solid var(--border-color); margin-bottom: 1.5rem; }
                    pre { font-family: var(--font-family-mono); white-space: pre-wrap; word-break: break-all; background-color: #1e1e1e; padding: 1rem; border-radius: 8px; border: 1px solid var(--border-color); max-height: 40vh; overflow-y: auto; }
                    .terminal-input-wrapper { display: flex; margin-top: 1rem; gap: 1rem; align-items: center; }
                    input { flex-grow: 1; padding: 0.75rem; background-color: var(--bg-light); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 6px; font-size: 1rem; font-family: var(--font-family-mono); }
                </style>
                <section><h2>Console & Logs</h2><h3>Creation / Status Log</h3><pre id="creation-status"></pre><h3>Live Server Console</h3><pre id="terminal-output"></pre><div class="terminal-input-wrapper"><span>&gt;</span><input type="text" id="terminal-command" placeholder="Enter a server command..."></div></section>
            `;
        }
        connectedCallback() {
            const creationLog = this.shadowRoot.getElementById('creation-status');
            const terminalOutput = this.shadowRoot.getElementById('terminal-output');
            const terminalInput = this.shadowRoot.getElementById('terminal-command');
            const autoScroll = el => el.scrollTop = el.scrollHeight;
            socket.on('creation-status', msg => { creationLog.textContent += msg; autoScroll(creationLog); });
            socket.on('terminal-output', msg => { terminalOutput.textContent += msg; autoScroll(terminalOutput); });
            socket.on('script-stopped', () => { terminalOutput.textContent += '\n--- Server stopped --- \n'; autoScroll(terminalOutput); });
            terminalInput.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.value) { socket.emit('terminal-command', e.target.value); e.target.value = ''; } });
        }
    }

    class ModpackInstaller extends HTMLElement {
        constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this.shadowRoot.innerHTML = `
                 <style>
                    :host { display: block; }
                    h2 { font-size: 1.75rem; font-weight: 500; color: var(--text-primary); padding-bottom: 0.5rem; border-bottom: 1px solid var(--border-color); margin-bottom: 1.5rem; }
                   .modpack-tabs { display: flex; gap: 0.5rem; margin-bottom: 1.5rem; border-bottom: 1px solid var(--border-color); }
                   .modpack-tab { padding: 0.75rem 1.5rem; border: none; background: transparent; color: var(--text-secondary); cursor: pointer; border-bottom: 3px solid transparent; transition: all 0.2s; font-size: 1rem; }
                   .modpack-tab.active[data-source="curseforge"] { color: var(--curseforge-orange); border-bottom-color: var(--curseforge-orange); }
                   .modpack-tab.active[data-source="modrinth"] { color: var(--modrinth-green); border-bottom-color: var(--modrinth-green); }
                   #modpack-search-form { display: flex; gap: 1rem; margin-bottom: 1.5rem; }
                   #modpack-search-query { flex-grow: 1; padding: 0.75rem; background-color: var(--bg-light); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 6px; font-size: 1rem; }
                   .results-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 1.5rem; }
                   .modpack-card { background-color: var(--bg-medium); border-radius: 12px; padding: 1.5rem; border-top: 4px solid var(--border-color); display: flex; flex-direction: column; gap: 1rem; }
                    .modpack-card[data-source="curseforge"] { border-top-color: var(--curseforge-orange); }
                    .modpack-card[data-source="modrinth"] { border-top-color: var(--modrinth-green); }
                    .modpack-header { display: flex; gap: 1rem; align-items: center; }
                    .modpack-icon { width: 64px; height: 64px; border-radius: 8px; flex-shrink: 0; background-color: var(--bg-dark); }
                    .modpack-title { font-size: 1.2rem; font-weight: 500; }
                    .modpack-author { font-size: 0.9rem; color: var(--text-secondary); }
                    .modpack-description { font-size: 0.9rem; color: var(--text-secondary); flex-grow: 1; }
                    .btn { padding: 0.75rem 1.25rem; border: none; border-radius: 8px; cursor: pointer; font-size: 0.95rem; font-weight: 500; transition: all 0.2s; display: inline-flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 5px var(--shadow-color-dark); text-decoration: none; color: #fff; }
                    .install-btn { width: 100%; margin-top: auto; background-color: var(--accent-green); }
                    .btn-primary { background-color: var(--accent-blue); }
                 </style>
                 <section><h2>Install Modpacks</h2>
                    <div class="modpack-tabs">
                        <button class="modpack-tab active" data-source="curseforge">CurseForge</button>
                        <button class="modpack-tab" data-source="modrinth">Modrinth</button>
                    </div>
                    <form id="modpack-search-form"><input type="text" id="modpack-search-query" placeholder="Search for modpacks..." required><button type="submit" class="btn btn-primary">Search</button></form>
                    <div id="modpack-search-results" class="results-grid"></div>
                 </section>
            `;
        }
        connectedCallback() {
            this.currentSource = 'curseforge';
            this.form = this.shadowRoot.getElementById('modpack-search-form');
            this.queryInput = this.shadowRoot.getElementById('modpack-search-query');
            this.resultsContainer = this.shadowRoot.getElementById('modpack-search-results');
            this.shadowRoot.querySelectorAll('.modpack-tab').forEach(t => t.addEventListener('click', () => { this.shadowRoot.querySelector('.modpack-tab.active').classList.remove('active'); t.classList.add('active'); this.currentSource = t.dataset.source; }));
            this.form.addEventListener('submit', e => { e.preventDefault(); if (!this.queryInput.value) return; this.resultsContainer.innerHTML = '<p>Searching...</p>'; socket.emit('search-modpacks', { source: this.currentSource, query: this.queryInput.value }); });
            socket.on('modpack-search-results', ({ results, error }) => this.renderResults(results, error));
        }
        renderResults(results, error) {
            this.resultsContainer.innerHTML = '';
            if (error) { this.resultsContainer.innerHTML = `<p class="error">${error}</p>`; return; }
            if (!results || results.length === 0) { this.resultsContainer.innerHTML = '<p>No results found.</p>'; return; }
            results.forEach(pack => {
                const card = document.createElement('div');
                card.className = 'modpack-card';
                card.dataset.source = pack.source;
                card.innerHTML = `<div class="modpack-header"><img src="${pack.icon_url}" alt="" class="modpack-icon" onerror="this.style.display='none'"><div><div class="modpack-title">${pack.title}</div><div class="modpack-author">by ${pack.author}</div></div></div><p class="modpack-description">${pack.description}</p><button class="btn install-btn">Install</button>`;
                card.querySelector('.install-btn').addEventListener('click', () => this.installModpack(pack));
                this.resultsContainer.appendChild(card);
            });
        }
        installModpack(pack) {
            const serverName = prompt(`Enter a name for the '${pack.title}' server:`, pack.title.replace(/[^a-zA-Z0-9]/g, ''));
            if (!serverName) return;
            const ram = prompt("Enter RAM amount in GB:", "4");
            if (!ram) return;
            socket.emit('create-modpack-server', { serverName, projectId: pack.id, source: pack.source, ram });
            showToast(`Started creating server '${serverName}'... Check logs for progress.`);
            window.location.hash = '#logs';
        }
    }

    class PluginManager extends HTMLElement {
        constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this.shadowRoot.innerHTML = `
                <style>
                    :host { display: block; }
                     h2 { font-size: 1.75rem; font-weight: 500; color: var(--text-primary); padding-bottom: 0.5rem; border-bottom: 1px solid var(--border-color); margin-bottom: 1.5rem; }
                    #plugin-search-form { display: flex; gap: 1rem; margin-bottom: 1.5rem; }
                    #plugin-search-query { flex-grow: 1; padding: 0.75rem; background-color: var(--bg-light); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 6px; font-size: 1rem; }
                    .results-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 1.5rem; }
                    .plugin-card { background-color: var(--bg-medium); border-radius: 12px; padding: 1.5rem; display: flex; flex-direction: column; gap: 1rem; transition: all 0.2s; border-left: 5px solid; }
                    .plugin-card:hover { transform: translateY(-4px); box-shadow: 0 8px 20px var(--shadow-color-dark); }
                    .plugin-card[data-source="Hangar"] { border-left-color: var(--hangar-purple); }
                    .plugin-card[data-source="Modrinth"] { border-left-color: var(--modrinth-green); }
                    .plugin-card[data-source="Spiget"] { border-left-color: var(--spiget-blue); }
                    .plugin-header { display: flex; gap: 1rem; align-items: center; }
                    .plugin-icon { width: 64px; height: 64px; border-radius: 8px; flex-shrink: 0; background-color: var(--bg-dark); object-fit: cover; }
                    .plugin-title { font-size: 1.2rem; font-weight: 500; }
                    .plugin-meta { font-size: 0.85rem; color: var(--text-secondary); flex-grow: 1; line-height: 1.4; }
                    .btn { padding: 0.75rem 1.25rem; border: none; border-radius: 8px; cursor: pointer; font-size: 0.95rem; font-weight: 500; transition: all 0.2s; display: inline-flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 2px 5px var(--shadow-color-dark); text-decoration: none; color: #fff; }
                    .download-btn { width: 100%; margin-top: auto; background-color: var(--accent-green); }
                    .btn-primary { background-color: var(--accent-blue); }
                    #server-selection { margin-bottom: 1rem; }
                    #server-select { width: 100%; padding: 0.75rem; background-color: var(--bg-light); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 6px; font-size: 1rem; }
                    .error { color: var(--accent-red); }
                    .warning { color: var(--spiget-blue); margin-bottom: 1rem; background-color: rgba(255, 165, 0, 0.1); border: 1px solid var(--spiget-blue); padding: 0.75rem; border-radius: 8px; }
                    
                    .plugin-layout { display: grid; grid-template-columns: 260px 1fr; gap: 1.5rem; }
                    .category-list { background-color: var(--bg-medium); border-radius: 12px; padding: 1rem; overflow-y: auto; max-height: 70vh; }
                    .category-list h3 { font-size: 1.2rem; font-weight: 500; color: var(--text-secondary); border-bottom: 1px solid var(--border-color); padding-bottom: 0.5rem; margin-top: 0; }
                    .category-item { padding: 0.6rem; cursor: pointer; border-radius: 6px; display: flex; justify-content: space-between; align-items: center; font-weight: 500; }
                    .category-item:hover, .category-item.active { background-color: var(--bg-light); }
                    .category-count { font-size: 0.8rem; color: var(--text-secondary); background-color: var(--bg-dark); padding: 2px 6px; border-radius: 4px; }
                </style>
                <section><h2>Plugin Installer</h2>
                     <div id="server-selection"><label for="server-select">Install to server:</label><select id="server-select"><option>Loading servers...</option></select></div>
                    <form id="plugin-search-form"><input type="text" id="plugin-search-query" placeholder="Search all sources..." required><button type="submit" class="btn btn-primary">Search</button></form>
                    <div class="plugin-layout">
                        <div class="category-list">
                             <h3>Spigot Browser</h3>
                             <div id="spigot-browser"></div>
                            <h3>Spigot Categories</h3>
                            <div id="spigot-categories"></div>
                        </div>
                        <div id="plugin-search-results-wrapper">
                            <div id="search-error-warning" style="display: none;" class="warning"></div>
                            <div id="plugin-search-results" class="results-grid"></div>
                        </div>
                    </div>
                </section>
            `;
        }

        connectedCallback() {
            this.form = this.shadowRoot.getElementById('plugin-search-form');
            this.queryInput = this.shadowRoot.getElementById('plugin-search-query');
            this.resultsContainer = this.shadowRoot.getElementById('plugin-search-results');
            this.serverSelect = this.shadowRoot.getElementById('server-select');
            this.spigotCategories = this.shadowRoot.getElementById('spigot-categories');
            this.spigotBrowser = this.shadowRoot.getElementById('spigot-browser');
            this.errorWarning = this.shadowRoot.getElementById('search-error-warning');

            this.form.addEventListener('submit', e => {
                e.preventDefault();
                const query = this.queryInput.value;
                const serverName = this.serverSelect.value;
                if (!query || !serverName) { this.resultsContainer.innerHTML = '<p class="error">Please select a server and enter a search query.</p>'; return; }
                this.resultsContainer.innerHTML = '<p>Searching...</p>';
                this.errorWarning.style.display = 'none';
                socket.emit('search-plugins', { query, serverName });
                this.clearActiveCategory();
            });

            socket.on('plugin-search-results', ({ results, error, errors }) => {
                if (errors && errors.length > 0) {
                    this.errorWarning.textContent = `Warning: The following sources failed to return results: ${errors.join(', ')}. The list may be incomplete.`;
                    this.errorWarning.style.display = 'block';
                } else {
                    this.errorWarning.style.display = 'none';
                }
                this.renderResults(results, error)
            });
            socket.on('existing-servers', ({ servers }) => {
                const currentServer = this.serverSelect.value;
                this.serverSelect.innerHTML = '';
                if (!servers || servers.length === 0) { this.serverSelect.innerHTML = '<option disabled selected>No servers available</option>'; return; }
                servers.forEach(serverName => {
                    const option = document.createElement('option');
                    option.value = serverName;
                    option.textContent = serverName;
                    if (serverName === currentServer) option.selected = true;
                    this.serverSelect.appendChild(option);
                });
            });
            socket.on('spigot-categories', ({ categories, error }) => {
                if(error) { this.spigotCategories.innerHTML = `<p class="error">${error}</p>`; return; }
                this.renderSpigotCategories(categories)
            });

            this.renderSpigotBrowser();
            socket.emit('get-spigot-categories'); // Fetch categories on component load
        }

        clearActiveCategory() {
            const active = this.shadowRoot.querySelector('.category-item.active');
            if (active) active.classList.remove('active');
        }

        renderSpigotBrowser() {
            const sorts = [{ key: '-downloads', name: 'Top Plugins' }, { key: '-updateDate', name: 'New Plugins' }];
            sorts.forEach(sort => {
                const item = document.createElement('div');
                item.className = 'category-item';
                item.textContent = sort.name;
                item.addEventListener('click', () => {
                    this.resultsContainer.innerHTML = '<p>Loading plugins...</p>';
                    this.errorWarning.style.display = 'none';
                    socket.emit('get-spigot-resources', { sort: sort.key });
                    this.clearActiveCategory();
                    item.classList.add('active');
                });
                this.spigotBrowser.appendChild(item);
            });
        }

        renderSpigotCategories(categories) {
            this.spigotCategories.innerHTML = '';
            if (!categories) return;
            categories.forEach(cat => {
                const item = document.createElement('div');
                item.className = 'category-item';
                item.dataset.categoryId = cat.id;
                item.innerHTML = `<span>${cat.name}</span><span class="category-count">${cat.resources.toLocaleString()}</span>`;
                item.addEventListener('click', () => {
                    this.resultsContainer.innerHTML = '<p>Loading plugins...</p>';
                     this.errorWarning.style.display = 'none';
                    socket.emit('get-spigot-plugins-by-category', { categoryId: cat.id });
                    this.clearActiveCategory();
                    item.classList.add('active');
                });
                this.spigotCategories.appendChild(item);
            });
        }

        renderResults(results, error) {
            this.resultsContainer.innerHTML = '';
            if (error) {
                this.resultsContainer.innerHTML = `<p class="error">${error}</p>`;
                return;
            }
            if (!results || results.length === 0) {
                this.resultsContainer.innerHTML = '<p>No results found.</p>';
                return;
            }

            results.forEach(plugin => {
                const card = document.createElement('div');
                card.className = 'plugin-card';
                card.dataset.source = plugin.source;
                card.innerHTML = `
                    <div class="plugin-header">
                        <img src="${plugin.icon_url || ''}" alt="" class="plugin-icon" onerror="this.style.display='none'">
                        <div>
                            <div class="plugin-title">${plugin.name}</div>
                            <div class="plugin-meta">
                                By <strong>${plugin.author}</strong> • ${plugin.downloads.toLocaleString()} downloads<br>
                                Source: <strong>${plugin.source}</strong>
                            </div>
                        </div>
                    </div>
                    <button class="btn download-btn">Download to server</button>
                `;
                card.querySelector('.download-btn').addEventListener('click', () => this.downloadPlugin(plugin));
                this.resultsContainer.appendChild(card);
            });
        }

        downloadPlugin(plugin) {
            const serverName = this.serverSelect.value;
            if (!serverName) { showToast('Please select a server first!', 'error'); return; }
            socket.emit('download-plugin', { pluginId: plugin.id, serverName, source: plugin.source });
            showToast(`Downloading ${plugin.name}... Check logs for progress.`);
            window.location.hash = '#logs';
        }
    }

    class FileManager extends HTMLElement {
        constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this.shadowRoot.innerHTML = `
                <style>
                    :host { display: block; }
                     h2 { font-size: 1.75rem; font-weight: 500; color: var(--text-primary); padding-bottom: 0.5rem; border-bottom: 1px solid var(--border-color); margin-bottom: 1.5rem; }
                    .file-manager-layout { display: grid; grid-template-columns: 320px 1fr; gap: 1.5rem; height: 75vh; }
                    .file-browser, .file-viewer { background-color: var(--bg-medium); border-radius: 12px; padding: 1.5rem; overflow: auto; display: flex; flex-direction: column; }
                    #server-selection { margin-bottom: 1rem; }
                    #server-select { width: 100%; padding: 0.75rem; background-color: var(--bg-light); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 6px; font-size: 1rem; }
                    
                    .browser-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1rem; }
                    .btn { padding: 0.5rem 1rem; border: none; border-radius: 6px; cursor: pointer; font-size: 0.85rem; font-weight: 500; transition: all 0.2s; display: inline-flex; align-items: center; justify-content: center; gap: 6px; box-shadow: 0 2px 4px var(--shadow-color-dark); text-decoration: none; color: #fff; }
                    .btn-primary { background-color: var(--accent-blue); }
                    .btn-secondary { background-color: #555; }
                    .btn-danger { background-color: var(--accent-red); }
                    .btn-small { padding: 0.4rem 0.8rem; font-size: 0.8rem; }

                    #current-path { background-color: var(--bg-dark); padding: 0.5rem 0.75rem; border-radius: 6px; font-family: var(--font-family-mono); color: var(--text-secondary); font-size: 0.9rem; margin-bottom: 1rem; border: 1px solid var(--border-color); white-space: nowrap; overflow-x: auto; }
                    
                    #file-list-wrapper { flex-grow: 1; overflow-y: auto; }
                    #file-list { list-style: none; padding: 0; margin: 0; }
                    .file-item { display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem; cursor: pointer; border-radius: 6px; user-select: none; }
                    .file-item:hover, .file-item.selected { background-color: var(--bg-light); }
                    .file-item input[type="checkbox"] { margin-right: 0.5rem; }
                    .file-icon { width: 20px; height: 20px; flex-shrink: 0; background-size: contain; background-repeat: no-repeat; background-position: center; }
                    .file-icon.folder { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23a0a0a0' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'%3E%3C/path%3E%3C/svg%3E"); }
                    .file-icon.file { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23a0a0a0' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z'%3E%3C/path%3E%3Cpolyline points='13 2 13 9 20 9'%3E%3C/polyline%3E%3C/svg%3E"); }
                    .file-icon.zip { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23a0a0a0'%3E%3Cpath d='M20 6h-8L10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-2 6h-2v2h2v2h-2v2h-2v-2h-2v-2h2v-2h-2v-2h2v2h2v-2h2v2z'/%3E%3C/svg%3E"); }

                    #file-content { flex-grow: 1; background-color: var(--bg-dark); border: 1px solid var(--border-color); color: var(--text-primary); border-radius: 6px; font-family: var(--font-family-mono); font-size: 0.9rem; resize: none; }
                    .viewer-actions { margin-top: 1rem; display: flex; flex-wrap: wrap; gap: 1rem; }
                    #editing-file-path { font-family: var(--font-family-mono); font-size: 0.9rem; color: var(--text-secondary); margin-bottom: 0.5rem; }
                </style>
                <section>
                    <h2>File Manager</h2>
                    <div id="server-selection">
                        <label for="server-select">Select Server:</label>
                        <select id="server-select"><option>Loading servers...</option></select>
                    </div>
                    <div class="file-manager-layout">
                        <div class="file-browser">
                             <div class="browser-actions">
                                <button id="upload-btn" class="btn btn-primary">Upload</button>
                                <input type="file" id="file-upload-input" style="display: none;">
                                <button id="new-folder-btn" class="btn btn-secondary">New Folder</button>
                                <button id="rename-btn" class="btn btn-secondary">Rename</button>
                                <button id="zip-btn" class="btn btn-secondary">Zip</button>
                                <button id="extract-btn" class="btn btn-secondary">Extract</button>
                                <button id="delete-btn" class="btn btn-danger">Delete</button>
                            </div>
                            <div id="current-path">/</div>
                            <div id="file-list-wrapper"><ul id="file-list"></ul></div>
                        </div>
                        <div class="file-viewer">
                            <h3 id="editing-file-path">No file selected</h3>
                            <textarea id="file-content" placeholder="Select a file to view or edit its content..."></textarea>
                            <div class="viewer-actions">
                                <button id="save-file-btn" class="btn btn-primary" disabled>Save Content</button>
                            </div>
                        </div>
                    </div>
                </section>
            `;
        }

        connectedCallback() {
            this.serverSelect = this.shadowRoot.getElementById('server-select');
            this.fileList = this.shadowRoot.getElementById('file-list');
            this.fileContent = this.shadowRoot.getElementById('file-content');
            this.currentPathEl = this.shadowRoot.getElementById('current-path');
            this.editingFilePathEl = this.shadowRoot.getElementById('editing-file-path');
            this.saveBtn = this.shadowRoot.getElementById('save-file-btn');
            this.deleteBtn = this.shadowRoot.getElementById('delete-btn');
            this.uploadBtn = this.shadowRoot.getElementById('upload-btn');
            this.uploadInput = this.shadowRoot.getElementById('file-upload-input');
            this.newFolderBtn = this.shadowRoot.getElementById('new-folder-btn');
            this.renameBtn = this.shadowRoot.getElementById('rename-btn');
            this.zipBtn = this.shadowRoot.getElementById('zip-btn');
            this.extractBtn = this.shadowRoot.getElementById('extract-btn');

            this.currentServer = null;
            this.currentFilePath = null;
            this.selectedItems = new Set();

            this.serverSelect.addEventListener('change', () => {
                this.currentServer = this.serverSelect.value;
                this.resetFileView();
                this.requestFiles('/');
            });

            this.uploadBtn.addEventListener('click', () => this.uploadInput.click());
            this.uploadInput.addEventListener('change', (e) => this.handleUpload(e.target.files[0]));
            this.newFolderBtn.addEventListener('click', () => this.createNewFolder());
            this.renameBtn.addEventListener('click', () => this.renameSelectedItem());
            this.deleteBtn.addEventListener('click', () => this.deleteSelectedItems());
            this.zipBtn.addEventListener('click', () => this.zipSelectedItems());
            this.extractBtn.addEventListener('click', () => this.extractSelectedItem());
            this.saveBtn.addEventListener('click', () => this.saveFile());

            socket.on('existing-servers', ({ servers }) => this.populateServerList(servers));
            socket.on('file-list', ({ files, path }) => this.renderFiles(files, path));
            socket.on('file-content', ({ content, path }) => this.renderFileContent(content, path));
            socket.on('file-manager-error', ({ error }) => showToast(error, 'error'));
            socket.on('file-manager-success', ({ message }) => {
                showToast(message, 'success');
                this.requestFiles(this.currentPathEl.textContent);
                this.resetFileView();
            });
        }

        resetFileView() {
            this.fileContent.value = '';
            this.editingFilePathEl.textContent = 'No file selected';
            this.currentFilePath = null;
            this.saveBtn.disabled = true;
            this.selectedItems.clear();
        }

        requestFiles(path) {
            if (!this.currentServer) return;
            socket.emit('list-files', { serverName: this.currentServer, subPath: path });
        }

        populateServerList(servers) {
            const currentServer = this.serverSelect.value;
            this.serverSelect.innerHTML = '';
            if (!servers || servers.length === 0) {
                this.serverSelect.innerHTML = '<option disabled selected>No servers available</option>'; return;
            }
            servers.forEach(serverName => {
                const option = document.createElement('option');
                option.value = serverName;
                option.textContent = serverName;
                if (serverName === currentServer) option.selected = true;
                this.serverSelect.appendChild(option);
            });
            if (!this.currentServer && servers.length > 0) {
                this.currentServer = servers[0];
                this.serverSelect.value = servers[0];
                this.requestFiles('/');
            }
        }

        renderFiles(files, path) {
            this.fileList.innerHTML = '';
            this.currentPathEl.textContent = path;
            this.selectedItems.clear();

            if (path !== '/') {
                const parentDir = document.createElement('li');
                parentDir.className = 'file-item';
                parentDir.innerHTML = `<span class="file-icon folder"></span><span>..</span>`;
                parentDir.addEventListener('click', () => {
                    const parentPath = path.substring(0, path.lastIndexOf('/')) || '/';
                    this.requestFiles(parentPath);
                });
                this.fileList.appendChild(parentDir);
            }

            files.sort((a, b) => a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1);

            files.forEach(file => {
                const item = document.createElement('li');
                item.className = 'file-item';
                const fullPath = path === '/' ? file.name : `${path}/${file.name}`;
                item.dataset.path = fullPath;

                const iconClass = file.isDirectory ? 'folder' : (file.name.endsWith('.zip') ? 'zip' : 'file');
                item.innerHTML = `<input type="checkbox"><span class="file-icon ${iconClass}"></span><span>${file.name}</span>`;

                item.querySelector('input[type="checkbox"]').addEventListener('change', (e) => {
                    if (e.target.checked) this.selectedItems.add(fullPath); else this.selectedItems.delete(fullPath);
                });

                item.querySelector('span').addEventListener('click', () => {
                    if (file.isDirectory) {
                        this.requestFiles(fullPath);
                    } else {
                        socket.emit('read-file', { serverName: this.currentServer, filePath: fullPath });
                    }
                });
                this.fileList.appendChild(item);
            });
        }

        renderFileContent(content, path) {
            this.fileContent.value = content;
            this.editingFilePathEl.textContent = `Editing: ${path}`;
            this.currentFilePath = path;
            this.saveBtn.disabled = false;
        }

        handleUpload(file) {
            if (!file || !this.currentServer) return;
            const formData = new FormData();
            formData.append('file', file);
            formData.append('serverName', this.currentServer);
            formData.append('subPath', this.currentPathEl.textContent);

            fetch('/upload', { method: 'POST', body: formData })
                .then(res => res.json().then(data => ({ ok: res.ok, data })))
                .then(({ ok, data }) => {
                    if (ok) {
                        showToast(data.message, 'success');
                        this.requestFiles(this.currentPathEl.textContent);
                    } else {
                        throw new Error(data.message || 'Upload failed');
                    }
                    this.uploadInput.value = ''; // Reset input
                })
                .catch(err => showToast(err.message, 'error'));
        }
        
        createNewFolder() {
            const folderName = prompt("Enter new folder name:");
            if (!folderName || !this.currentServer) return;
            const currentDir = this.currentPathEl.textContent;
            const fullPath = currentDir === '/' ? folderName : `${currentDir}/${folderName}`;
            socket.emit('create-folder', { serverName: this.currentServer, folderPath: fullPath });
        }

        renameSelectedItem() {
            if (this.selectedItems.size !== 1) { return showToast('Please select exactly one item to rename.', 'error'); }
            const oldPath = this.selectedItems.values().next().value;
            const oldName = oldPath.split('/').pop();
            const newName = prompt("Enter new name:", oldName);
            if (!newName || newName === oldName) return;
            socket.emit('rename-item', { serverName: this.currentServer, oldPath, newName });
        }

        deleteSelectedItems() {
            if (this.selectedItems.size === 0) { return showToast('Please select items to delete.', 'error'); }
            const items = Array.from(this.selectedItems);
            if (confirm(`Are you sure you want to delete ${items.length} item(s)?`)) {
                items.forEach(filePath => socket.emit('delete-file', { serverName: this.currentServer, filePath }));
            }
        }

        zipSelectedItems() {
            if (this.selectedItems.size === 0) { return showToast('Please select items to zip.', 'error'); }
            const zipFileName = prompt("Enter name for the ZIP file:", "archive.zip");
            if (!zipFileName) return;

            const items = Array.from(this.selectedItems).map(path => ({ path }));
            socket.emit('zip-items', { 
                serverName: this.currentServer, 
                items, 
                zipFileName, 
                destinationPath: this.currentPathEl.textContent
            });
        }

        extractSelectedItem() {
            if (this.selectedItems.size !== 1) { return showToast('Please select a single .zip file to extract.', 'error'); }
            const zipFilePath = this.selectedItems.values().next().value;
            if (!zipFilePath.endsWith('.zip')) { return showToast('Selected item is not a zip file.', 'error'); }
            if (confirm(`Extract all contents of '${zipFilePath.split('/').pop()}'?`)) {
                socket.emit('extract-zip', { serverName: this.currentServer, zipFilePath });
            }
        }

        saveFile() {
            if (!this.currentServer || !this.currentFilePath) { return showToast('No file open to save.', 'error'); }
            socket.emit('write-file', { 
                serverName: this.currentServer, 
                filePath: this.currentFilePath, 
                content: this.fileContent.value 
            });
        }
    }

    customElements.define('side-bar', SideBar);
    customElements.define('server-controls', ServerControls);
    customElements.define('server-list', ServerList);
    customElements.define('create-server-form', CreateServerForm);
    customElements.define('server-logs', ServerLogs);
    customElements.define('modpack-installer', ModpackInstaller);
    customElements.define('plugin-manager', PluginManager);
    customElements.define('file-manager', FileManager);

    const sideBar = document.querySelector('side-bar');
    const mainContent = document.querySelector('.main-content');
    const sections = {
        '#servers': mainContent.querySelector('server-list'),
        '#create': mainContent.querySelector('create-server-form'),
        '#modpacks': mainContent.querySelector('modpack-installer'),
        '#plugins': mainContent.querySelector('plugin-manager'),
        '#files': mainContent.querySelector('file-manager'),
        '#logs': mainContent.querySelector('server-logs'),
    };
    
    const navigate = () => {
        const hash = window.location.hash || '#servers';
        Object.values(sections).forEach(s => s.style.display = 'none');
        const activeSection = sections[hash];
        if (activeSection) {
            activeSection.style.display = 'block';
        }
        sideBar.updateActiveLink(hash);
    };

    window.addEventListener('hashchange', navigate);
    
    // Initial Load
    navigate();
    socket.emit('get-existing-servers');

    // Add a global toast container if not present
    if (!document.getElementById('toast-container')) {
        const container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }
});
