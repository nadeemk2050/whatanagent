/* =====================================================================
   AlignTasks — WhatsApp-Style Mobile Chat Interface
   - Automatically shown on mobile viewports (<= 768px) after login.
   - Displays every AlignTasks section as its own WhatsApp-style chat:
       1. Tasks for All (pinned)
       2. My Personal Tasks (pinned)
       3. Every Project in Project Management
       4. Every Personal Project in My Personal Projects
   - Typing & sending inside any chat writes directly into that section
     through the exact same AlignTasks APIs / Firestore collections.
   ===================================================================== */
(function () {
    'use strict';

    const MOBILE_MAX_WIDTH = 768;
    const AVATAR_COLORS = [
        '#008069', '#0284c7', '#7c3aed', '#d97706',
        '#be123c', '#0f766e', '#4f46e5', '#b45309',
        '#047857', '#6d28d9'
    ];
    const SENDER_COLORS = [
        '#008069', '#1d4ed8', '#7c3aed', '#b45309',
        '#be123c', '#0f766e', '#9333ea', '#0369a1'
    ];

    const state = {
        forceMode: 'classic',   // 'classic' (default landing page) | 'chat' (opt-in from menu)
        activeChatId: null,     // 'tasks_for_all' | 'personal_tasks' | 'project:<id>' | 'personal_project:<id>'
        listFilter: 'all',      // 'all' | 'tasks' | 'projects' | 'personal'
        listQuery: '',
        roomFilter: 'pending',  // 'pending' | 'all' | 'done'
        roomQuery: '',
        optionsOpen: false,
        sending: false,
        lastMsgCount: 0,
        lastChatIdRendered: null,
        sheetTask: null,
        mounted: false
    };

    function isMobileViewport() {
        return window.innerWidth <= MOBILE_MAX_WIDTH;
    }

    function isAppLoggedIn() {
        const app = document.getElementById('app-screen');
        const auth = document.getElementById('auth-screen');
        if (!app || app.classList.contains('hidden')) return false;
        if (auth && !auth.classList.contains('hidden')) return false;
        return true;
    }

    function shouldShowChat() {
        if (!isAppLoggedIn()) return false;
        return state.forceMode === 'chat';
    }

    function esc(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function hashIdx(str, len) {
        let h = 0;
        const s = String(str || '');
        for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
        return Math.abs(h) % len;
    }

    function initials(name) {
        const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
        if (!parts.length) return '?';
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[1][0]).toUpperCase();
    }

    function toMs(val) {
        if (!val) return 0;
        if (typeof val === 'number') return val;
        if (val.toDate) { try { return val.toDate().getTime() || 0; } catch (e) { return 0; } }
        if (typeof val === 'object' && val.seconds != null) return val.seconds * 1000;
        const t = new Date(val).getTime();
        return Number.isNaN(t) ? 0 : t;
    }

    function formatClock(ms) {
        if (!ms) return '';
        const d = new Date(ms);
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    function formatListTime(ms) {
        if (!ms) return '';
        const d = new Date(ms);
        const now = new Date();
        const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const startYesterday = startToday - 86400000;
        if (ms >= startToday) return formatClock(ms);
        if (ms >= startYesterday) return 'Yesterday';
        return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    }

    function formatDateSeparator(ms) {
        if (!ms) return 'Tasks';
        const d = new Date(ms);
        const now = new Date();
        const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const startYesterday = startToday - 86400000;
        if (ms >= startToday) return 'Today';
        if (ms >= startYesterday) return 'Yesterday';
        return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function formatDue(val) {
        if (!val) return '';
        const ms = toMs(val);
        if (!ms) return String(val);
        const d = new Date(ms);
        return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' +
            d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    function isOverdue(task) {
        if (!task || task.status === 'Done' || !task.dueDate) return false;
        const ms = toMs(task.dueDate);
        return ms > 0 && ms < Date.now();
    }

    function taskAuthorLabel(task) {
        const raw = task.createdByName || task.createdByHandle || task.createdBy || '';
        if (!raw) return '';
        return String(raw).includes('@') ? String(raw).split('@')[0] : String(raw);
    }

    function isMine(task, chatKind, bridgeState) {
        if (chatKind === 'personal_tasks' || chatKind === 'personal_project') return true;
        const me = bridgeState.currentUser || {};
        const prof = bridgeState.currentUserProfile || {};
        const myEmail = String(me.email || prof.email || '').toLowerCase();
        const myName = String(prof.name || prof.handle || '').toLowerCase();
        const createdBy = String(task.createdBy || task.createdByEmail || '').toLowerCase();
        const createdName = String(task.createdByName || task.createdByHandle || '').toLowerCase();
        if (myEmail && createdBy && myEmail === createdBy) return true;
        if (myName && createdName && myName === createdName) return true;
        if (!createdBy && !createdName) return true;
        return false;
    }

    function getBridge() {
        return window.__alignMobileBridge || null;
    }

    function buildChatDirectory(data) {
        const chats = [];

        const tfa = Array.isArray(data.tasksForAll) ? data.tasksForAll : [];
        const tfaPending = tfa.filter(t => t.status !== 'Done');
        const tfaLatest = tfa[0] || null;
        chats.push({
            id: 'tasks_for_all',
            kind: 'tasks_for_all',
            group: 'tasks',
            pinned: true,
            title: 'Tasks for All',
            subtitle: 'Team shared tasks',
            avatarText: 'ALL',
            avatarBg: '#008069',
            tasks: tfa,
            pendingCount: tfaPending.length,
            doneCount: tfa.length - tfaPending.length,
            latestTask: tfaLatest,
            latestMs: tfaLatest ? toMs(tfaLatest.createdAt || tfaLatest.lastUpdatedAt) : 0
        });

        const pt = Array.isArray(data.personalTasks) ? data.personalTasks : [];
        const ptPending = pt.filter(t => t.status !== 'Done');
        const ptLatest = pt[0] || null;
        chats.push({
            id: 'personal_tasks',
            kind: 'personal_tasks',
            group: 'personal',
            pinned: true,
            title: 'My Personal Tasks',
            subtitle: 'Private to you',
            avatarText: 'ME',
            avatarBg: '#6d28d9',
            tasks: pt,
            pendingCount: ptPending.length,
            doneCount: pt.length - ptPending.length,
            latestTask: ptLatest,
            latestMs: ptLatest ? toMs(ptLatest.createdAt || ptLatest.updatedAt) : 0
        });

        const projects = Array.isArray(data.projects) ? data.projects : [];
        const projectMap = data.projectTasksMap || {};
        projects.forEach(p => {
            const list = Array.isArray(projectMap[p.id]) ? projectMap[p.id] : [];
            const pend = list.filter(t => t.status !== 'Done');
            const latest = list[0] || null;
            chats.push({
                id: 'project:' + p.id,
                kind: 'project',
                projectId: p.id,
                project: p,
                group: 'projects',
                pinned: false,
                title: p.name || 'Untitled Project',
                subtitle: 'Project Management',
                tag: 'Project',
                avatarText: initials(p.name || 'P'),
                avatarBg: AVATAR_COLORS[hashIdx(p.id || p.name, AVATAR_COLORS.length)],
                tasks: list,
                pendingCount: pend.length,
                doneCount: list.length - pend.length,
                latestTask: latest,
                latestMs: latest ? toMs(latest.createdAt || latest.lastUpdatedAt) : toMs(p.createdAt)
            });
        });

        const pProjects = Array.isArray(data.personalProjects) ? data.personalProjects : [];
        const ppMap = data.personalProjectTasksMap || {};
        pProjects.forEach(p => {
            const list = Array.isArray(ppMap[p.id]) ? ppMap[p.id] : [];
            const pend = list.filter(t => t.status !== 'Done');
            const latest = list[0] || null;
            chats.push({
                id: 'personal_project:' + p.id,
                kind: 'personal_project',
                projectId: p.id,
                project: p,
                group: 'personal',
                pinned: false,
                title: p.name || 'Personal Project',
                subtitle: 'My Personal Projects',
                tag: 'Personal',
                avatarText: initials(p.name || 'PP'),
                avatarBg: AVATAR_COLORS[(hashIdx(p.id || p.name, AVATAR_COLORS.length) + 3) % AVATAR_COLORS.length],
                tasks: list,
                pendingCount: pend.length,
                doneCount: list.length - pend.length,
                latestTask: latest,
                latestMs: latest ? toMs(latest.createdAt || latest.lastUpdatedAt) : toMs(p.createdAt)
            });
        });

        // Keep pinned chats first, sort remaining projects by most recent activity
        chats.sort((a, b) => {
            if (a.pinned && !b.pinned) return -1;
            if (!a.pinned && b.pinned) return 1;
            if (a.pinned && b.pinned) return a.id === 'tasks_for_all' ? -1 : 1;
            return (b.latestMs || 0) - (a.latestMs || 0);
        });

        return chats;
    }

    function mountDOM() {
        if (state.mounted) return;
        state.mounted = true;

        const root = document.createElement('div');
        root.id = 'ats-mobile-app';
        root.innerHTML = `
            <!-- SCREEN 1: WHATSAPP-STYLE CHATS LIST -->
            <section id="ats-mc-list-view" class="ats-mc-view" aria-label="AlignTasks Chats">
                <div class="ats-mc-header">
                    <div class="ats-mc-header-title-wrap">
                        <div class="ats-mc-brand">AlignTasks</div>
                        <div id="ats-mc-team-sub" class="ats-mc-subtitle">Tap any section to chat &amp; add tasks</div>
                    </div>
                    <button type="button" id="ats-mc-list-search-btn" class="ats-mc-icon-btn" title="Search chats" aria-label="Search chats">
                        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                    </button>
                    <button type="button" id="ats-mc-menu-btn" class="ats-mc-icon-btn" title="Menu" aria-label="More options">
                        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="1.4" fill="currentColor"></circle><circle cx="12" cy="12" r="1.4" fill="currentColor"></circle><circle cx="12" cy="19" r="1.4" fill="currentColor"></circle></svg>
                    </button>
                </div>

                <div id="ats-mc-list-search-bar" class="ats-mc-search-bar">
                    <input id="ats-mc-list-search-input" class="ats-mc-search-input" type="search" placeholder="Search sections, projects, or tasks…" autocomplete="off" />
                    <button type="button" id="ats-mc-list-search-close" class="ats-mc-search-clear" aria-label="Close search">&times;</button>
                </div>

                <div id="ats-mc-pills" class="ats-mc-pills">
                    <button type="button" class="ats-mc-pill active" data-filter="all">All</button>
                    <button type="button" class="ats-mc-pill" data-filter="tasks">Tasks</button>
                    <button type="button" class="ats-mc-pill" data-filter="projects">Projects</button>
                    <button type="button" class="ats-mc-pill" data-filter="personal">Personal</button>
                </div>

                <div id="ats-mc-chat-list" class="ats-mc-chat-list"></div>

                <button type="button" id="ats-mc-fab" class="ats-mc-fab" title="New project chat" aria-label="New project">＋</button>

                <div id="ats-mc-menu" class="ats-mc-menu" role="menu">
                    <button type="button" class="ats-mc-menu-item" data-act="classic">🖥️ Classic Board View</button>
                    <div class="ats-mc-menu-sep"></div>
                    <button type="button" class="ats-mc-menu-item" data-act="new-project">📁 New Team Project</button>
                    <button type="button" class="ats-mc-menu-item" data-act="new-personal-project">🔒 New Personal Project</button>
                    <button type="button" class="ats-mc-menu-item" data-act="completed">✅ Completed Tasks</button>
                    <button type="button" class="ats-mc-menu-item" data-act="reminders">🔔 Reminders</button>
                    <div class="ats-mc-menu-sep"></div>
                    <button type="button" class="ats-mc-menu-item" data-act="profile">👤 Edit Profile</button>
                    <button type="button" class="ats-mc-menu-item" data-act="staff">👥 Team Members</button>
                    <button type="button" class="ats-mc-menu-item" data-act="wa">💬 WhatsApp &amp; Fetch Group</button>
                    <button type="button" class="ats-mc-menu-item" data-act="crm">📇 CRM</button>
                    <button type="button" class="ats-mc-menu-item" data-act="vessels">🚢 Vessel &amp; Containers</button>
                    <button type="button" class="ats-mc-menu-item" data-act="notify">📲 Push Notifications</button>
                    <div class="ats-mc-menu-sep"></div>
                    <button type="button" class="ats-mc-menu-item danger" data-act="logout">🚪 Logout</button>
                </div>
            </section>

            <!-- SCREEN 2: INDIVIDUAL SECTION CHAT ROOM -->
            <section id="ats-mc-room-view" class="ats-mc-view" aria-label="Task Chat">
                <div class="ats-mc-header">
                    <button type="button" id="ats-mc-back-btn" class="ats-mc-icon-btn" title="Back to chats" aria-label="Back">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                    </button>
                    <div id="ats-mc-room-avatar" class="ats-mc-avatar sm" style="background:#00a884;">ALL</div>
                    <div class="ats-mc-header-title-wrap">
                        <div id="ats-mc-room-title" class="ats-mc-brand" style="font-size:16.5px;">Tasks for All</div>
                        <div id="ats-mc-room-sub" class="ats-mc-subtitle">0 pending</div>
                    </div>
                    <button type="button" id="ats-mc-room-search-btn" class="ats-mc-icon-btn" title="Search in chat" aria-label="Search in chat">
                        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                    </button>
                    <button type="button" id="ats-mc-room-classic-btn" class="ats-mc-icon-btn" title="Open Classic Board View" aria-label="Classic View">
                        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="3" width="7" height="7" rx="1.5"></rect><rect x="3" y="14" width="7" height="7" rx="1.5"></rect><rect x="14" y="14" width="7" height="7" rx="1.5"></rect></svg>
                    </button>
                </div>

                <div id="ats-mc-room-search-bar" class="ats-mc-search-bar">
                    <input id="ats-mc-room-search-input" class="ats-mc-search-input" type="search" placeholder="Search tasks in this chat…" autocomplete="off" />
                    <button type="button" id="ats-mc-room-search-close" class="ats-mc-search-clear" aria-label="Close search">&times;</button>
                </div>

                <div class="ats-mc-room-subbar">
                    <div class="ats-mc-room-tabs">
                        <button type="button" class="ats-mc-room-tab active" data-rfilter="pending">Pending <span id="ats-mc-rtab-pending">0</span></button>
                        <button type="button" class="ats-mc-room-tab" data-rfilter="all">All</button>
                        <button type="button" class="ats-mc-room-tab" data-rfilter="done">Done <span id="ats-mc-rtab-done">0</span></button>
                    </div>
                    <button type="button" id="ats-mc-room-reminders" class="ats-mc-room-mini-btn" title="Scheduled reminders for this section">🔔 Reminders</button>
                </div>

                <div id="ats-mc-messages" class="ats-mc-messages"></div>

                <form id="ats-mc-composer" class="ats-mc-composer-wrap" autocomplete="off">
                    <div id="ats-mc-options-tray" class="ats-mc-options-tray">
                        <div class="ats-mc-opt-field">
                            <label for="ats-mc-opt-due">Due date (optional)</label>
                            <input id="ats-mc-opt-due" type="datetime-local" />
                        </div>
                        <div id="ats-mc-opt-assignee-wrap" class="ats-mc-opt-field">
                            <label for="ats-mc-opt-assignee">Assign to</label>
                            <select id="ats-mc-opt-assignee"><option value="">Anyone</option></select>
                        </div>
                        <div id="ats-mc-opt-cat-wrap" class="ats-mc-opt-field" style="display:none;">
                            <label for="ats-mc-opt-cat">Category</label>
                            <select id="ats-mc-opt-cat">
                                <option value="General">General</option>
                                <option value="Calls &amp; WhatsApp">Calls &amp; WhatsApp</option>
                                <option value="Trade &amp; Deals">Trade &amp; Deals</option>
                                <option value="Finance &amp; Payments">Finance &amp; Payments</option>
                                <option value="Follow-up">Follow-up</option>
                                <option value="Private">Private</option>
                            </select>
                        </div>
                        <div id="ats-mc-opt-prio-wrap" class="ats-mc-opt-field" style="display:none;">
                            <label for="ats-mc-opt-prio">Priority</label>
                            <select id="ats-mc-opt-prio">
                                <option value="normal">Normal</option>
                                <option value="high">High</option>
                                <option value="urgent">Urgent</option>
                            </select>
                        </div>
                        <div class="ats-mc-opt-field" style="flex:1 1 100%;">
                            <input id="ats-mc-audio-file" type="file" accept="audio/*" style="display:none;" />
                            <button type="button" id="ats-mc-audio-upload-btn" class="ats-mc-audio-upload-btn">🎙️ Upload voice / audio file (AI summary)</button>
                        </div>
                    </div>

                    <div id="ats-mc-ai-status" class="ats-mc-ai-status" role="status" aria-live="polite">
                        <span class="ats-mc-ai-spinner"></span>
                        <span id="ats-mc-ai-status-text">✨ AI is analyzing your voice note…</span>
                    </div>

                    <div class="ats-mc-composer-row">
                        <div class="ats-mc-input-pill">
                            <button type="button" id="ats-mc-opt-toggle" class="ats-mc-opt-toggle" title="Due date / Assignee / Audio upload" aria-label="Task options">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><line x1="12" y1="8" x2="12" y2="16"></line><line x1="8" y1="12" x2="16" y2="12"></line></svg>
                            </button>
                            <textarea id="ats-mc-input" class="ats-mc-textarea" rows="1" placeholder="Type a task or tap mic…"></textarea>
                        </div>
                        <button type="submit" id="ats-mc-send-btn" class="ats-mc-send-btn" data-mode="mic" title="Record voice note (AI summary)" aria-label="Record voice note">
                            <svg class="ats-mc-icon-mic" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10v2a7 7 0 0 0 14 0v-2"></path><line x1="12" y1="19" x2="12" y2="22"></line><line x1="8" y1="22" x2="16" y2="22"></line></svg>
                            <svg class="ats-mc-icon-send" style="display:none;" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
                        </button>
                    </div>

                    <div class="ats-mc-rec-row">
                        <button type="button" id="ats-mc-rec-cancel" class="ats-mc-rec-cancel" title="Cancel recording" aria-label="Cancel recording">
                            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>
                        </button>
                        <div class="ats-mc-rec-pill">
                            <span class="ats-mc-rec-dot"></span>
                            <span id="ats-mc-rec-timer" class="ats-mc-rec-timer">0:00</span>
                            <span class="ats-mc-rec-bars" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></span>
                            <span class="ats-mc-rec-hint">Tap ➤ for AI task</span>
                        </div>
                        <button type="button" id="ats-mc-rec-send" class="ats-mc-send-btn" title="Send audio for AI task summary" aria-label="Send recording">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
                        </button>
                    </div>
                </form>
            </section>

            <!-- BOTTOM ACTION SHEET (Task Actions / New Project) -->
            <div id="ats-mc-sheet-backdrop" class="ats-mc-sheet-backdrop">
                <div class="ats-mc-sheet" role="dialog" aria-modal="true">
                    <div class="ats-mc-sheet-handle"></div>
                    <div id="ats-mc-sheet-preview" class="ats-mc-sheet-preview" style="display:none;"></div>
                    <div id="ats-mc-sheet-actions" class="ats-mc-sheet-actions"></div>
                </div>
            </div>

            <div id="ats-mc-toast" class="ats-mc-toast" role="status" aria-live="polite"></div>
        `;
        document.body.appendChild(root);

        const returnFab = document.createElement('button');
        returnFab.id = 'ats-return-chat-fab';
        returnFab.type = 'button';
        returnFab.innerHTML = '<span>💬</span><span>Chat View</span>';
        returnFab.addEventListener('click', () => setMode('chat'));
        document.body.appendChild(returnFab);

        bindEvents();
    }

    function bindEvents() {
        const app = document.getElementById('ats-mobile-app');
        const menu = document.getElementById('ats-mc-menu');
        const menuBtn = document.getElementById('ats-mc-menu-btn');

        // Header menu toggle
        menuBtn.addEventListener('click', e => {
            e.stopPropagation();
            menu.classList.toggle('open');
        });
        document.addEventListener('click', e => {
            if (menu.classList.contains('open') && !menu.contains(e.target) && !menuBtn.contains(e.target)) {
                menu.classList.remove('open');
            }
        });

        // Menu actions
        menu.addEventListener('click', e => {
            const btn = e.target.closest('.ats-mc-menu-item');
            if (!btn) return;
            menu.classList.remove('open');
            const act = btn.getAttribute('data-act');
            const b = getBridge();
            if (!b) return;
            if (act === 'classic') { setMode('classic'); return; }
            if (act === 'new-project') { b.openNewProject(); return; }
            if (act === 'new-personal-project') { b.openNewPersonalProject(); return; }
            if (act === 'completed') { b.triggerMenu('menu-completed-tasks'); return; }
            if (act === 'reminders') { b.triggerMenu('menu-scheduled-reminders'); return; }
            if (act === 'profile') { b.triggerMenu('menu-edit-profile'); return; }
            if (act === 'staff') { setMode('classic'); b.triggerMenu('menu-add-subusers'); return; }
            if (act === 'wa') { b.triggerMenu('menu-wa-account'); return; }
            if (act === 'crm') { b.triggerMenu('menu-crm'); return; }
            if (act === 'vessels') { b.triggerMenu('menu-vessels'); return; }
            if (act === 'notify') { b.triggerMenu('menu-push-notify'); return; }
            if (act === 'logout') { b.triggerMenu('menu-logout'); return; }
        });

        // List search
        const listSearchBtn = document.getElementById('ats-mc-list-search-btn');
        const listSearchBar = document.getElementById('ats-mc-list-search-bar');
        const listSearchInput = document.getElementById('ats-mc-list-search-input');
        const listSearchClose = document.getElementById('ats-mc-list-search-close');
        listSearchBtn.addEventListener('click', () => {
            const open = !listSearchBar.classList.contains('open');
            listSearchBar.classList.toggle('open', open);
            if (open) listSearchInput.focus();
            else { state.listQuery = ''; listSearchInput.value = ''; render(); }
        });
        listSearchClose.addEventListener('click', () => {
            listSearchBar.classList.remove('open');
            state.listQuery = '';
            listSearchInput.value = '';
            render();
        });
        listSearchInput.addEventListener('input', () => {
            state.listQuery = listSearchInput.value || '';
            renderChatList();
        });

        // Filter pills
        document.getElementById('ats-mc-pills').addEventListener('click', e => {
            const pill = e.target.closest('.ats-mc-pill');
            if (!pill) return;
            state.listFilter = pill.getAttribute('data-filter') || 'all';
            document.querySelectorAll('#ats-mc-pills .ats-mc-pill').forEach(p => {
                p.classList.toggle('active', p === pill);
            });
            renderChatList();
        });

        // Chat row tap
        document.getElementById('ats-mc-chat-list').addEventListener('click', e => {
            const row = e.target.closest('.ats-mc-chat-row');
            if (!row) return;
            openChat(row.getAttribute('data-chat-id'));
        });

        // FAB -> New Project / Personal Project sheet
        document.getElementById('ats-mc-fab').addEventListener('click', () => {
            openSheet(null, [
                {
                    label: '📁  New Team Project Chat',
                    cls: 'primary',
                    onClick: () => { const b = getBridge(); if (b) b.openNewProject(); }
                },
                {
                    label: '🔒  New Personal Project Chat',
                    onClick: () => { const b = getBridge(); if (b) b.openNewPersonalProject(); }
                },
                {
                    label: '📋  Jump to Tasks for All',
                    onClick: () => openChat('tasks_for_all')
                },
                {
                    label: '✨  Jump to My Personal Tasks',
                    onClick: () => openChat('personal_tasks')
                }
            ]);
        });

        // Room back button
        document.getElementById('ats-mc-back-btn').addEventListener('click', () => {
            closeChat(true);
        });

        // Browser/hardware back button support on mobile
        window.addEventListener('popstate', () => {
            if (state.activeChatId && app.classList.contains('in-room')) {
                closeChat(false);
            }
        });

        // Room classic toggle
        document.getElementById('ats-mc-room-classic-btn').addEventListener('click', () => {
            const b = getBridge();
            const cid = state.activeChatId || '';
            setMode('classic');
            if (b) {
                if (cid === 'personal_tasks') b.openClassicSection('personal-tasks-page');
                else if (cid.startsWith('project:')) b.openClassicSection('projects-page');
                else if (cid.startsWith('personal_project:')) b.openClassicSection('personal-projects-page');
                else b.openClassicSection('tasks-page');
            }
        });

        // Room search
        const roomSearchBtn = document.getElementById('ats-mc-room-search-btn');
        const roomSearchBar = document.getElementById('ats-mc-room-search-bar');
        const roomSearchInput = document.getElementById('ats-mc-room-search-input');
        const roomSearchClose = document.getElementById('ats-mc-room-search-close');
        roomSearchBtn.addEventListener('click', () => {
            const open = !roomSearchBar.classList.contains('open');
            roomSearchBar.classList.toggle('open', open);
            if (open) roomSearchInput.focus();
            else { state.roomQuery = ''; roomSearchInput.value = ''; renderRoom(false); }
        });
        roomSearchClose.addEventListener('click', () => {
            roomSearchBar.classList.remove('open');
            state.roomQuery = '';
            roomSearchInput.value = '';
            renderRoom(false);
        });
        roomSearchInput.addEventListener('input', () => {
            state.roomQuery = roomSearchInput.value || '';
            renderRoom(false);
        });

        // Room Pending / All / Done tabs
        document.querySelector('.ats-mc-room-tabs').addEventListener('click', e => {
            const tab = e.target.closest('.ats-mc-room-tab');
            if (!tab) return;
            state.roomFilter = tab.getAttribute('data-rfilter') || 'pending';
            document.querySelectorAll('.ats-mc-room-tab').forEach(t => {
                t.classList.toggle('active', t === tab);
            });
            renderRoom(true);
        });

        // Room scheduled reminders button
        document.getElementById('ats-mc-room-reminders').addEventListener('click', () => {
            const b = getBridge();
            const chat = getActiveChat();
            if (!b || !chat) return;
            b.openScheduledReminders({
                type: chat.kind,
                projectId: chat.projectId || '',
                name: chat.title
            });
        });

        // Message bubble click -> action sheet (or comments chip directly)
        document.getElementById('ats-mc-messages').addEventListener('click', e => {
            const commentBtn = e.target.closest('.ats-mc-comment-trigger');
            const bubble = e.target.closest('.ats-mc-bubble');
            if (!bubble) return;
            const taskId = bubble.getAttribute('data-task-id');
            const chat = getActiveChat();
            if (!chat || !taskId) return;
            const task = (chat.tasks || []).find(t => t.id === taskId);
            if (!task) return;
            const b = getBridge();
            if (!b) return;

            if (commentBtn) {
                e.stopPropagation();
                b.openComments(task, { type: chat.kind, taskId: task.id, projectId: chat.projectId || '' });
                return;
            }

            const isDone = task.status === 'Done';
            const ctx = {
                taskType: chat.kind,
                taskId: task.id,
                projectId: chat.projectId || '',
                isDone
            };

            const actions = [
                {
                    label: isDone ? '↩️  Reopen Task' : '✓  Mark Task Done',
                    cls: 'primary',
                    onClick: () => b.toggleTaskDone(ctx)
                }
            ];
            if (chat.kind === 'tasks_for_all' || chat.kind === 'project') {
                const cCount = (task.comments && task.comments.length) || 0;
                actions.push({
                    label: '💬  Comments' + (cCount ? ' (' + cCount + ')' : ''),
                    onClick: () => b.openComments(task, { type: chat.kind, taskId: task.id, projectId: chat.projectId || '' })
                });
            }
            actions.push(
                {
                    label: '✏️  Edit Task',
                    onClick: () => b.openEdit(ctx)
                },
                {
                    label: '🔔  WhatsApp Reminder',
                    onClick: () => b.openReminder(chat.kind, task.id, chat.projectId || '')
                },
                {
                    label: '📋  Copy Text',
                    onClick: () => {
                        const txt = task.description || '';
                        if (navigator.clipboard && navigator.clipboard.writeText) {
                            navigator.clipboard.writeText(txt).catch(() => {});
                        }
                    }
                },
                {
                    label: '🗑️  Delete Task',
                    cls: 'danger',
                    onClick: () => b.deleteTask(ctx)
                }
            );
            openSheet(task.description || '', actions);
        });

        // Options tray toggle (due date / assignee / category / upload audio)
        const optToggle = document.getElementById('ats-mc-opt-toggle');
        const optTray = document.getElementById('ats-mc-options-tray');
        optToggle.addEventListener('click', () => {
            state.optionsOpen = !state.optionsOpen;
            optTray.classList.toggle('open', state.optionsOpen);
            optToggle.classList.toggle('active', state.optionsOpen);
        });

        // Upload audio file fallback (for WhatsApp voice notes or devices without live mic)
        const audioFileInput = document.getElementById('ats-mc-audio-file');
        const audioUploadBtn = document.getElementById('ats-mc-audio-upload-btn');
        if (audioUploadBtn && audioFileInput) {
            audioUploadBtn.addEventListener('click', () => audioFileInput.click());
            audioFileInput.addEventListener('change', async () => {
                const file = audioFileInput.files && audioFileInput.files[0];
                audioFileInput.value = '';
                if (!file) return;
                if (state.optionsOpen) {
                    state.optionsOpen = false;
                    optTray.classList.remove('open');
                    optToggle.classList.remove('active');
                }
                await processAudioBlob(file, file.type || 'audio/webm');
            });
        }

        // Auto-grow composer textarea & toggle Mic <-> Send icon like WhatsApp
        const input = document.getElementById('ats-mc-input');
        const actionBtn = document.getElementById('ats-mc-send-btn');
        const updateActionBtn = () => {
            if (!actionBtn) return;
            const hasText = Boolean((input.value || '').trim());
            actionBtn.setAttribute('data-mode', hasText ? 'send' : 'mic');
            actionBtn.title = hasText ? 'Send task' : 'Record voice note (AI summary)';
            actionBtn.setAttribute('aria-label', hasText ? 'Send task' : 'Record voice note');
            const sendIcon = actionBtn.querySelector('.ats-mc-icon-send');
            const micIcon = actionBtn.querySelector('.ats-mc-icon-mic');
            if (sendIcon) sendIcon.style.display = hasText ? '' : 'none';
            if (micIcon) micIcon.style.display = hasText ? 'none' : '';
        };
        updateActionBtn();
        input.addEventListener('input', () => {
            autoGrowTextarea(input);
            updateActionBtn();
        });
        input.addEventListener('keydown', e => {
            // Desktop convenience: Enter sends (Shift+Enter adds newline); on touch phones Enter makes newline and green button sends
            if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) {
                e.preventDefault();
                if ((input.value || '').trim()) {
                    document.getElementById('ats-mc-composer').requestSubmit();
                }
            }
        });

        // Voice recording bar buttons
        const recCancelBtn = document.getElementById('ats-mc-rec-cancel');
        const recSendBtn = document.getElementById('ats-mc-rec-send');
        if (recCancelBtn) recCancelBtn.addEventListener('click', () => stopVoiceRecording(false));
        if (recSendBtn) recSendBtn.addEventListener('click', () => stopVoiceRecording(true));

        // Composer submit -> send text task OR start voice recording when empty
        document.getElementById('ats-mc-composer').addEventListener('submit', async e => {
            e.preventDefault();
            if (state.sending || voiceState.busy) return;
            const text = (input.value || '').trim();
            if (!text) {
                await startVoiceRecording();
                return;
            }
            const chat = getActiveChat();
            const b = getBridge();
            if (!chat || !b) return;

            const dueVal = (document.getElementById('ats-mc-opt-due') || {}).value || '';
            const assigneeVal = (document.getElementById('ats-mc-opt-assignee') || {}).value || '';
            const catVal = (document.getElementById('ats-mc-opt-cat') || {}).value || 'General';
            const prioVal = (document.getElementById('ats-mc-opt-prio') || {}).value || 'normal';

            state.sending = true;
            actionBtn.disabled = true;
            try {
                const ok = await saveTaskToChat(chat, b, {
                    description: text,
                    assignee: assigneeVal,
                    dueDate: dueVal,
                    category: catVal,
                    priority: prioVal,
                    notes: ''
                });
                if (ok !== false) {
                    input.value = '';
                    autoGrowTextarea(input);
                    updateActionBtn();
                    resetComposerOptions();
                    afterTaskSaved();
                }
            } catch (err) {
                alert('Could not send task: ' + ((err && err.message) || err));
            } finally {
                state.sending = false;
                actionBtn.disabled = false;
            }
        });

        // Sheet backdrop close
        const backdrop = document.getElementById('ats-mc-sheet-backdrop');
        backdrop.addEventListener('click', e => {
            if (e.target === backdrop) closeSheet();
        });
    }

    const voiceState = {
        recording: false,
        busy: false,
        recorder: null,
        stream: null,
        chunks: [],
        mimeType: 'audio/webm',
        startedAt: 0,
        timerId: null,
        shouldSend: false
    };

    let toastTimer = null;
    function showToast(msg) {
        const el = document.getElementById('ats-mc-toast');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
    }

    function setAiStatus(text) {
        const bar = document.getElementById('ats-mc-ai-status');
        const label = document.getElementById('ats-mc-ai-status-text');
        if (!bar) return;
        if (text) {
            if (label) label.textContent = text;
            bar.classList.add('show');
        } else {
            bar.classList.remove('show');
        }
    }

    function resetComposerOptions() {
        const optTray = document.getElementById('ats-mc-options-tray');
        const optToggle = document.getElementById('ats-mc-opt-toggle');
        if (document.getElementById('ats-mc-opt-due')) document.getElementById('ats-mc-opt-due').value = '';
        if (document.getElementById('ats-mc-opt-assignee')) document.getElementById('ats-mc-opt-assignee').value = '';
        if (state.optionsOpen) {
            state.optionsOpen = false;
            if (optTray) optTray.classList.remove('open');
            if (optToggle) optToggle.classList.remove('active');
        }
    }

    function afterTaskSaved() {
        if (state.roomFilter === 'done') {
            state.roomFilter = 'pending';
            document.querySelectorAll('.ats-mc-room-tab').forEach(t => {
                t.classList.toggle('active', t.getAttribute('data-rfilter') === 'pending');
            });
        }
        setTimeout(() => {
            renderRoom(true);
            scrollMessagesToBottom();
        }, 80);
    }

    async function saveTaskToChat(chat, b, item) {
        if (chat.kind === 'tasks_for_all') {
            return b.addTaskForAll({
                description: item.description,
                assigneeHandle: item.assignee || '',
                dueDate: item.dueDate || ''
            });
        }
        if (chat.kind === 'personal_tasks') {
            return b.addPersonalTask({
                description: item.description,
                category: item.category || 'General',
                priority: item.priority || 'normal',
                dueDate: item.dueDate || '',
                notes: item.notes || ''
            });
        }
        if (chat.kind === 'project') {
            return b.addProjectTask({
                projectId: chat.projectId,
                description: item.description,
                assigneeEmail: item.assignee || '',
                dueDate: item.dueDate || ''
            });
        }
        if (chat.kind === 'personal_project') {
            return b.addPersonalProjectTask({
                projectId: chat.projectId,
                description: item.description,
                dueDate: item.dueDate || ''
            });
        }
        return false;
    }

    function pickSupportedAudioMime() {
        if (typeof MediaRecorder === 'undefined') return '';
        const candidates = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/mp4',
            'audio/ogg;codecs=opus',
            'audio/ogg'
        ];
        for (const m of candidates) {
            try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) { /* ignore */ }
        }
        return '';
    }

    function formatRecTime(sec) {
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function cleanupVoiceStream() {
        if (voiceState.timerId) {
            clearInterval(voiceState.timerId);
            voiceState.timerId = null;
        }
        if (voiceState.stream) {
            try { voiceState.stream.getTracks().forEach(t => t.stop()); } catch (e) { /* ignore */ }
            voiceState.stream = null;
        }
        voiceState.recording = false;
        voiceState.recorder = null;
        const wrap = document.getElementById('ats-mc-composer');
        if (wrap) wrap.classList.remove('recording');
    }

    async function startVoiceRecording() {
        if (voiceState.recording || voiceState.busy) return;
        const chat = getActiveChat();
        if (!chat) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
            showToast('Live mic not supported here — tap ＋ to upload an audio file.');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mime = pickSupportedAudioMime();
            const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);

            voiceState.stream = stream;
            voiceState.recorder = recorder;
            voiceState.chunks = [];
            voiceState.mimeType = mime || recorder.mimeType || 'audio/webm';
            voiceState.recording = true;
            voiceState.shouldSend = false;
            voiceState.startedAt = Date.now();

            const wrap = document.getElementById('ats-mc-composer');
            const timerEl = document.getElementById('ats-mc-rec-timer');
            if (timerEl) timerEl.textContent = '0:00';
            if (wrap) wrap.classList.add('recording');

            recorder.ondataavailable = ev => {
                if (ev.data && ev.data.size > 0) voiceState.chunks.push(ev.data);
            };
            recorder.onstop = async () => {
                const sendIt = voiceState.shouldSend;
                const chunks = voiceState.chunks.slice();
                const recMime = (voiceState.mimeType || 'audio/webm').split(';')[0];
                const durationMs = Date.now() - voiceState.startedAt;
                cleanupVoiceStream();
                if (!sendIt) {
                    showToast('Voice recording cancelled');
                    return;
                }
                if (!chunks.length || durationMs < 350) {
                    showToast('Recording too short — hold or speak a little longer.');
                    return;
                }
                const blob = new Blob(chunks, { type: recMime });
                await processAudioBlob(blob, recMime);
            };

            recorder.start(250);
            voiceState.timerId = setInterval(() => {
                const sec = Math.floor((Date.now() - voiceState.startedAt) / 1000);
                if (timerEl) timerEl.textContent = formatRecTime(sec);
                if (sec >= 180) stopVoiceRecording(true);
            }, 300);
        } catch (err) {
            cleanupVoiceStream();
            const msg = (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError'))
                ? 'Microphone permission denied — allow mic access or tap ＋ to upload audio.'
                : ('Could not start microphone: ' + ((err && err.message) || err));
            alert(msg);
        }
    }

    function stopVoiceRecording(shouldSend) {
        if (!voiceState.recording || !voiceState.recorder) {
            cleanupVoiceStream();
            return;
        }
        voiceState.shouldSend = Boolean(shouldSend);
        try {
            if (voiceState.recorder.state !== 'inactive') voiceState.recorder.stop();
            else cleanupVoiceStream();
        } catch (e) {
            cleanupVoiceStream();
        }
    }

    function blobToBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const res = String(reader.result || '');
                const idx = res.indexOf(',');
                resolve(idx >= 0 ? res.slice(idx + 1) : res);
            };
            reader.onerror = () => reject(new Error('Failed to read audio recording'));
            reader.readAsDataURL(blob);
        });
    }

    function resolveAssigneeFromHint(hint, chatKind, staffList) {
        const needle = String(hint || '').trim().toLowerCase();
        if (!needle || !Array.isArray(staffList)) return '';
        const match = staffList.find(s => {
            const n = String(s.name || '').toLowerCase();
            const h = String(s.handle || '').toLowerCase();
            const e = String(s.email || '').toLowerCase();
            return n === needle || h === needle || e === needle || (n && n.includes(needle)) || (needle.length >= 3 && n && needle.includes(n));
        });
        if (!match) return '';
        return chatKind === 'project'
            ? (match.email || '')
            : (match.handle || match.name || match.email || '');
    }

    // Re-encode browser recordings (webm/opus, ogg, mp4) as 16 kHz mono WAV so Qwen3-ASR-Flash
    // accepts them reliably on every phone/browser without falling back to Gemini.
    async function blobToWav16kMono(blob) {
        try {
            const arr = await blob.arrayBuffer();
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            const tmp = new AC();
            const decoded = await tmp.decodeAudioData(arr.slice(0));
            try { tmp.close(); } catch (e0) { /* ignore */ }
            const targetRate = 16000;
            const dur = Math.min(decoded.duration || 0, 240);
            const frames = Math.max(1, Math.floor(dur * targetRate));
            const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
            if (!OAC) return null;
            const off = new OAC(1, frames, targetRate);
            const src = off.createBufferSource();
            src.buffer = decoded;
            src.connect(off.destination);
            src.start(0);
            const rendered = await off.startRendering();
            const pcm = rendered.getChannelData(0);
            const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
            const wstr = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
            wstr(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); wstr(8, 'WAVE'); wstr(12, 'fmt ');
            out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
            out.setUint32(24, targetRate, true); out.setUint32(28, targetRate * 2, true);
            out.setUint16(32, 2, true); out.setUint16(34, 16, true);
            wstr(36, 'data'); out.setUint32(40, pcm.length * 2, true);
            let o = 44;
            for (let i = 0; i < pcm.length; i++, o += 2) {
                const s = Math.max(-1, Math.min(1, pcm[i]));
                out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
            }
            return new Blob([out.buffer], { type: 'audio/wav' });
        } catch (e) {
            console.warn('[AlignTasks Voice] WAV conversion skipped:', e && e.message);
            return null;
        }
    }

    async function processAudioBlob(blob, mimeType) {
        const chat = getActiveChat();
        const b = getBridge();
        if (!chat || !b || typeof b.analyzeVoiceTask !== 'function') return;

        const actionBtn = document.getElementById('ats-mc-send-btn');
        voiceState.busy = true;
        if (actionBtn) actionBtn.disabled = true;
        setAiStatus('⚙️ Preparing audio…');

        try {
            const wavBlob = await blobToWav16kMono(blob);
            const sendBlob = wavBlob || blob;
            const sendMime = (wavBlob ? 'audio/wav' : (mimeType || blob.type || 'audio/webm')).split(';')[0];
            if (sendBlob.size > 12 * 1024 * 1024) {
                throw new Error('Recording is too large — please keep it under 3 minutes.');
            }

            setAiStatus('✨ AI is listening & summarizing your voice note…');
            const audioBase64 = await blobToBase64(sendBlob);
            const data = b.getState();
            const staffList = Array.isArray(data.staffList) ? data.staffList : [];
            const staffNames = staffList.map(s => s.name || s.handle || '').filter(Boolean);
            const now = new Date();
            const pad = n => (n < 10 ? '0' : '') + n;
            const nowLocal = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
            const timezone = (Intl && Intl.DateTimeFormat && Intl.DateTimeFormat().resolvedOptions().timeZone) || 'Asia/Dubai';

            const ai = await b.analyzeVoiceTask({
                audioBase64,
                mimeType: sendMime,
                sectionKind: chat.kind,
                sectionTitle: chat.title,
                staffNames,
                timezone,
                nowLocal
            });

            const taskTexts = (Array.isArray(ai && ai.tasks) && ai.tasks.length)
                ? ai.tasks
                : (ai && ai.summary ? [ai.summary] : []);
            if (!taskTexts.length) {
                throw new Error((ai && ai.error) || 'AI could not extract a task from the audio.');
            }

            setAiStatus('✨ Saving AI summary to ' + chat.title + '…');
            const manualDue = (document.getElementById('ats-mc-opt-due') || {}).value || '';
            const manualAssignee = (document.getElementById('ats-mc-opt-assignee') || {}).value || '';
            const catVal = (document.getElementById('ats-mc-opt-cat') || {}).value || 'General';
            const manualPrio = (document.getElementById('ats-mc-opt-prio') || {}).value || 'normal';

            const finalDue = manualDue || (ai.dueDate || '');
            const finalAssignee = manualAssignee || resolveAssigneeFromHint(ai.assigneeHint, chat.kind, staffList);
            const finalPrio = (manualPrio !== 'normal') ? manualPrio : (ai.priority || 'normal');
            const extraNotes = ai.notes || '';

            let addedCount = 0;
            for (let i = 0; i < taskTexts.length; i++) {
                const desc = String(taskTexts[i] || '').trim();
                if (!desc) continue;
                const ok = await saveTaskToChat(chat, b, {
                    description: desc,
                    assignee: finalAssignee,
                    dueDate: finalDue,
                    category: catVal,
                    priority: finalPrio,
                    notes: i === 0 ? extraNotes : ''
                });
                if (ok !== false) addedCount++;
            }

            if (addedCount > 0) {
                resetComposerOptions();
                afterTaskSaved();
                showToast(
                    addedCount === 1
                        ? ('✨ AI summary added to ' + chat.title)
                        : ('✨ ' + addedCount + ' AI tasks added to ' + chat.title)
                );
            }
        } catch (err) {
            alert('Voice task error: ' + ((err && err.message) || err));
        } finally {
            voiceState.busy = false;
            setAiStatus('');
            if (actionBtn) actionBtn.disabled = false;
        }
    }

    function autoGrowTextarea(el) {
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 112) + 'px';
    }

    function openSheet(previewText, actions) {
        const backdrop = document.getElementById('ats-mc-sheet-backdrop');
        const preview = document.getElementById('ats-mc-sheet-preview');
        const box = document.getElementById('ats-mc-sheet-actions');
        if (previewText) {
            preview.textContent = previewText;
            preview.style.display = 'block';
        } else {
            preview.style.display = 'none';
        }
        box.innerHTML = '';
        actions.forEach(a => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ats-mc-sheet-btn' + (a.cls ? ' ' + a.cls : '');
            btn.textContent = a.label;
            btn.addEventListener('click', () => {
                closeSheet();
                if (typeof a.onClick === 'function') a.onClick();
            });
            box.appendChild(btn);
        });
        backdrop.classList.add('open');
    }

    function closeSheet() {
        const backdrop = document.getElementById('ats-mc-sheet-backdrop');
        if (backdrop) backdrop.classList.remove('open');
    }

    function getActiveChat() {
        const b = getBridge();
        if (!b || !state.activeChatId) return null;
        const chats = buildChatDirectory(b.getState());
        return chats.find(c => c.id === state.activeChatId) || null;
    }

    function openChat(chatId) {
        if (!chatId) return;
        state.activeChatId = chatId;
        state.roomQuery = '';
        state.roomFilter = 'pending';
        state.optionsOpen = false;
        state.lastChatIdRendered = null;

        const roomSearchBar = document.getElementById('ats-mc-room-search-bar');
        const roomSearchInput = document.getElementById('ats-mc-room-search-input');
        if (roomSearchBar) roomSearchBar.classList.remove('open');
        if (roomSearchInput) roomSearchInput.value = '';
        const optTray = document.getElementById('ats-mc-options-tray');
        const optToggle = document.getElementById('ats-mc-opt-toggle');
        if (optTray) optTray.classList.remove('open');
        if (optToggle) optToggle.classList.remove('active');

        document.querySelectorAll('.ats-mc-room-tab').forEach(t => {
            t.classList.toggle('active', t.getAttribute('data-rfilter') === 'pending');
        });

        const app = document.getElementById('ats-mobile-app');
        if (app) app.classList.add('in-room');

        try { history.pushState({ atsMcRoom: chatId }, ''); } catch (e) { /* ignore */ }
        renderRoom(true);
    }

    function closeChat(popHistory) {
        if (voiceState.recording) stopVoiceRecording(false);
        state.activeChatId = null;
        const app = document.getElementById('ats-mobile-app');
        if (app) app.classList.remove('in-room');
        if (popHistory && history.state && history.state.atsMcRoom) {
            try { history.back(); } catch (e) { /* ignore */ }
        }
        renderChatList();
    }

    function scrollMessagesToBottom() {
        const feed = document.getElementById('ats-mc-messages');
        if (!feed) return;
        feed.scrollTop = feed.scrollHeight;
    }

    function renderChatList() {
        const b = getBridge();
        if (!b) return;
        const data = b.getState();
        const chats = buildChatDirectory(data);

        const teamSub = document.getElementById('ats-mc-team-sub');
        if (teamSub) {
            const parts = [];
            if (data.teamCtx && data.teamCtx.teamName) parts.push(data.teamCtx.teamName);
            const me = (data.currentUserProfile && (data.currentUserProfile.name || data.currentUserProfile.handle)) || '';
            if (me) parts.push(me);
            teamSub.textContent = parts.length ? parts.join(' · ') : 'Tap any section to chat & add tasks';
        }

        // Update filter pill counts
        const totalPending = chats.reduce((s, c) => s + c.pendingCount, 0);
        const pillAll = document.querySelector('#ats-mc-pills [data-filter="all"]');
        if (pillAll) pillAll.innerHTML = 'All' + (totalPending ? '<span class="ats-mc-pill-count">' + totalPending + '</span>' : '');

        const q = (state.listQuery || '').trim().toLowerCase();
        const filtered = chats.filter(c => {
            if (state.listFilter === 'tasks' && c.id !== 'tasks_for_all' && c.id !== 'personal_tasks') return false;
            if (state.listFilter === 'projects' && c.kind !== 'project') return false;
            if (state.listFilter === 'personal' && c.kind !== 'personal_tasks' && c.kind !== 'personal_project') return false;
            if (!q) return true;
            if (c.title.toLowerCase().includes(q) || (c.subtitle || '').toLowerCase().includes(q)) return true;
            return (c.tasks || []).some(t => String(t.description || '').toLowerCase().includes(q));
        });

        const host = document.getElementById('ats-mc-chat-list');
        if (!host) return;

        if (!filtered.length) {
            host.innerHTML = '<div style="padding:40px 20px;text-align:center;color:#667781;font-size:14px;">No matching chats yet. Tap <b>＋</b> to create a project chat.</div>';
            return;
        }

        const pinned = filtered.filter(c => c.pinned);
        const others = filtered.filter(c => !c.pinned);
        let html = '';

        const renderRow = c => {
            const latest = c.latestTask;
            let preview = 'Tap to add your first task…';
            if (latest) {
                const who = (c.kind === 'tasks_for_all' || c.kind === 'project') ? taskAuthorLabel(latest) : '';
                const donePrefix = latest.status === 'Done' ? '✓ ' : '';
                preview = donePrefix + (who ? who + ': ' : '') + (latest.description || '');
            }
            const tagHtml = c.tag
                ? `<span class="ats-mc-tag ${c.kind === 'personal_project' ? 'personal' : ''}">${esc(c.tag)}</span>`
                : '';
            const badgeHtml = c.pendingCount > 0
                ? `<span class="ats-mc-badge">${c.pendingCount}</span>`
                : (c.doneCount > 0 ? `<span class="ats-mc-badge muted">✓</span>` : '');
            return `
                <div class="ats-mc-chat-row" data-chat-id="${esc(c.id)}">
                    <div class="ats-mc-avatar" style="background:${c.avatarBg};">${esc(c.avatarText)}</div>
                    <div class="ats-mc-row-body">
                        <div class="ats-mc-row-top">
                            <div class="ats-mc-row-title">${esc(c.title)}</div>
                            <div class="ats-mc-row-time ${c.pendingCount > 0 ? 'has-pending' : ''}">${esc(formatListTime(c.latestMs))}</div>
                        </div>
                        <div class="ats-mc-row-bottom">
                            <div class="ats-mc-row-preview">${tagHtml}${esc(preview)}</div>
                            <div class="ats-mc-row-badges">
                                ${c.pinned ? '<span class="ats-mc-pin-icon" title="Pinned">📌</span>' : ''}
                                ${badgeHtml}
                            </div>
                        </div>
                    </div>
                </div>
            `;
        };

        if (pinned.length) {
            html += pinned.map(renderRow).join('');
        }
        if (others.length) {
            html += '<div class="ats-mc-section-divider">Projects &amp; Personal Projects (' + others.length + ')</div>';
            html += others.map(renderRow).join('');
        }

        host.innerHTML = html;
    }

    function configureComposerForChat(chat, data) {
        const input = document.getElementById('ats-mc-input');
        if (input) input.placeholder = 'Add task to ' + chat.title + '…';

        const assigneeWrap = document.getElementById('ats-mc-opt-assignee-wrap');
        const assigneeSel = document.getElementById('ats-mc-opt-assignee');
        const catWrap = document.getElementById('ats-mc-opt-cat-wrap');
        const prioWrap = document.getElementById('ats-mc-opt-prio-wrap');

        const isTeam = chat.kind === 'tasks_for_all' || chat.kind === 'project';
        const isPersonalTasks = chat.kind === 'personal_tasks';

        if (assigneeWrap) assigneeWrap.style.display = isTeam ? 'flex' : 'none';
        if (catWrap) catWrap.style.display = isPersonalTasks ? 'flex' : 'none';
        if (prioWrap) prioWrap.style.display = isPersonalTasks ? 'flex' : 'none';

        if (isTeam && assigneeSel) {
            const prev = assigneeSel.value;
            const staff = Array.isArray(data.staffList) ? data.staffList : [];
            const opts = ['<option value="">Anyone (unassigned)</option>'];
            staff.forEach(s => {
                const val = chat.kind === 'project'
                    ? (s.email || '')
                    : (s.handle || s.name || s.email || '');
                const label = s.name || s.email || s.handle || '';
                if (val && label) opts.push(`<option value="${esc(val)}">${esc(label)}</option>`);
            });
            assigneeSel.innerHTML = opts.join('');
            assigneeSel.value = prev || '';
        }
    }

    function renderRoom(forceScroll) {
        const b = getBridge();
        if (!b || !state.activeChatId) return;
        const data = b.getState();
        const chats = buildChatDirectory(data);
        const chat = chats.find(c => c.id === state.activeChatId);
        if (!chat) {
            closeChat(false);
            return;
        }

        const av = document.getElementById('ats-mc-room-avatar');
        const title = document.getElementById('ats-mc-room-title');
        const sub = document.getElementById('ats-mc-room-sub');
        if (av) { av.textContent = chat.avatarText; av.style.background = chat.avatarBg; }
        if (title) title.textContent = chat.title;
        if (sub) sub.textContent = `${chat.pendingCount} pending · ${chat.doneCount} done`;

        const pCount = document.getElementById('ats-mc-rtab-pending');
        const dCount = document.getElementById('ats-mc-rtab-done');
        if (pCount) pCount.textContent = String(chat.pendingCount);
        if (dCount) dCount.textContent = String(chat.doneCount);

        configureComposerForChat(chat, data);

        const q = (state.roomQuery || '').trim().toLowerCase();
        let list = (chat.tasks || []).filter(t => {
            if (state.roomFilter === 'pending' && t.status === 'Done') return false;
            if (state.roomFilter === 'done' && t.status !== 'Done') return false;
            if (!q) return true;
            const hay = [
                t.description, t.notes, t.category, t.assigneeName, t.assigneeEmail, t.createdByName
            ].join(' ').toLowerCase();
            return hay.includes(q);
        });

        // Chronological order (oldest -> newest) so latest tasks sit right above the WhatsApp input bar
        list = list.slice().sort((a, bTask) => {
            const ta = toMs(a.createdAt || a.lastUpdatedAt);
            const tb = toMs(bTask.createdAt || bTask.lastUpdatedAt);
            return ta - tb;
        });

        const feed = document.getElementById('ats-mc-messages');
        if (!feed) return;
        const wasNearBottom = (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 80;

        if (!list.length) {
            let msg = `No tasks in <b>${esc(chat.title)}</b> yet.<br>Type below to add your first task right here.`;
            if (state.roomQuery) {
                msg = `No tasks match "<b>${esc(state.roomQuery)}</b>".`;
            } else if (state.roomFilter === 'pending' && chat.doneCount > 0) {
                msg = `All caught up in <b>${esc(chat.title)}</b>!<br>${chat.doneCount} completed task${chat.doneCount === 1 ? '' : 's'} — tap <b>Done</b> above to view, or type below to add a new task.`;
            } else if (state.roomFilter === 'done') {
                msg = `No completed tasks in <b>${esc(chat.title)}</b> yet.`;
            }
            feed.innerHTML = `<div class="ats-mc-empty">${msg}</div>`;
            state.lastMsgCount = 0;
            state.lastChatIdRendered = chat.id;
            return;
        }

        let lastDateLabel = '';
        const parts = [];
        list.forEach(t => {
            const ms = toMs(t.createdAt || t.lastUpdatedAt);
            const dateLabel = formatDateSeparator(ms);
            if (dateLabel !== lastDateLabel) {
                parts.push(`<div class="ats-mc-date-chip">${esc(dateLabel)}</div>`);
                lastDateLabel = dateLabel;
            }
            const mine = isMine(t, chat.kind, data);
            const isDone = t.status === 'Done';
            const author = taskAuthorLabel(t);
            const showSender = !mine && author && (chat.kind === 'tasks_for_all' || chat.kind === 'project');
            const senderColor = SENDER_COLORS[hashIdx(author, SENDER_COLORS.length)];

            const chips = [];
            const assignee = t.assigneeName || (t.assigneeEmail ? String(t.assigneeEmail).split('@')[0] : '') || t.assigneeHandle || '';
            if (assignee) chips.push(`<span class="ats-mc-chip">👤 ${esc(assignee)}</span>`);
            if (t.dueDate) {
                const od = isOverdue(t);
                chips.push(`<span class="ats-mc-chip ${od ? 'overdue' : ''}">📅 ${esc(formatDue(t.dueDate))}</span>`);
            }
            if (t.priority && (t.priority === 'urgent' || t.priority === 'high')) {
                chips.push(`<span class="ats-mc-chip urgent">⚡ ${esc(t.priority)}</span>`);
            }
            if (t.category && t.category !== 'General') {
                chips.push(`<span class="ats-mc-chip">${esc(t.category)}</span>`);
            }
            const commentCount = Array.isArray(t.comments) ? t.comments.length : 0;
            if (commentCount > 0) {
                chips.push(`<button type="button" class="ats-mc-chip comments ats-mc-comment-trigger">💬 ${commentCount}</button>`);
            }

            parts.push(`
                <div class="ats-mc-msg-wrap ${mine ? 'out' : 'in'}">
                    <div class="ats-mc-bubble ${isDone ? 'is-done' : ''}" data-task-id="${esc(t.id)}">
                        ${showSender ? `<div class="ats-mc-sender" style="color:${senderColor};">${esc(author)}</div>` : ''}
                        <div class="ats-mc-text">${esc(t.description || '')}</div>
                        ${t.notes ? `<div class="ats-mc-notes">${esc(t.notes)}</div>` : ''}
                        ${chips.length ? `<div class="ats-mc-chips">${chips.join('')}</div>` : ''}
                        <div class="ats-mc-meta">
                            <span>${esc(formatClock(ms))}</span>
                            <span class="ats-mc-ticks ${isDone ? 'done' : ''}" title="${isDone ? 'Completed' : 'Pending'}">${isDone ? '✓✓' : '✓'}</span>
                        </div>
                    </div>
                </div>
            `);
        });

        feed.innerHTML = parts.join('');

        const chatChanged = state.lastChatIdRendered !== chat.id;
        const grew = list.length > state.lastMsgCount;
        state.lastChatIdRendered = chat.id;
        state.lastMsgCount = list.length;

        if (forceScroll || chatChanged || (grew && wasNearBottom)) {
            requestAnimationFrame(scrollMessagesToBottom);
        }
    }

    function syncVisibility() {
        mountDOM();
        const active = shouldShowChat();
        document.body.classList.toggle('ats-mobile-chat-active', active);

        const returnFab = document.getElementById('ats-return-chat-fab');
        if (returnFab) {
            returnFab.classList.remove('show');
        }

        if (active) {
            const b = getBridge();
            if (b && typeof b.ensureListeners === 'function') b.ensureListeners();
            render();
        }
    }

    function render() {
        if (!document.body.classList.contains('ats-mobile-chat-active')) return;
        renderChatList();
        if (state.activeChatId) renderRoom(false);
    }

    function setMode(mode) {
        state.forceMode = mode; // 'chat' | 'classic' | null
        syncVisibility();
    }

    // Throttle refreshes slightly so bursts of Firestore snapshots stay silky smooth
    let refreshTimer = null;
    function scheduleRefresh() {
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => {
            refreshTimer = null;
            syncVisibility();
        }, 40);
    }

    window.__alignMobileRefresh = scheduleRefresh;
    window.alignMobileChat = {
        setMode,
        openChat,
        closeChat,
        refresh: scheduleRefresh
    };

    function boot() {
        mountDOM();
        // Watch #app-screen and #auth-screen class changes so login / logout switches immediately
        const observer = new MutationObserver(() => scheduleRefresh());
        const appEl = document.getElementById('app-screen');
        const authEl = document.getElementById('auth-screen');
        if (appEl) observer.observe(appEl, { attributes: true, attributeFilter: ['class'] });
        if (authEl) observer.observe(authEl, { attributes: true, attributeFilter: ['class'] });

        window.addEventListener('resize', scheduleRefresh);
        window.addEventListener('orientationchange', scheduleRefresh);
        scheduleRefresh();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
