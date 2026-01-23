/**
 * Activity Analytics Pro
 * Main JavaScript Module
 * Handles data management, UI updates, timers, charts, and Firebase Sync
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import {
    getAuth,
    signInWithPopup,
    GoogleAuthProvider,
    signOut,
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
    getFirestore,
    doc,
    setDoc,
    getDoc,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// ============================================
// Firebase Configuration
// ============================================
// TODO: Replace with your project's config from Firebase Console
const firebaseConfig = {
    apiKey: "AIzaSyAirXyAeVEn8gEyKkQNWjCmEFJ4_HSElfw",
    authDomain: "my-time-tracker-7233b.firebaseapp.com",
    projectId: "my-time-tracker-7233b",
    storageBucket: "my-time-tracker-7233b.firebasestorage.app",
    messagingSenderId: "538360211886",
    appId: "1:538360211886:web:7de238d03ca1942be0803f",
    measurementId: "G-JYV73YX7RP"
};

// Initialize Firebase
let auth, db;
try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    console.log("Firebase initialized");
} catch (e) {
    console.error("Firebase initialization skipped (waiting for config):", e);
}

// ============================================
// State Management
// ============================================
const AppState = {
    categories: [
        { id: 1, name: '勉強', isRunning: false, startTime: null, color: '#2563eb' },
        { id: 2, name: '作業', isRunning: false, startTime: null, color: '#10b981' },
        { id: 3, name: '読書', isRunning: false, startTime: null, color: '#8b5cf6' },
        { id: 4, name: '筋トレ', isRunning: false, startTime: null, color: '#f59e0b' }
    ],
    history: [], // { date, catId, duration, categoryName }
    daily: {}, // { "2026/01/22": { goal, score } }
    categoryMap: {}, // { "categoryName": categoryId } - for reusing same names
    nextCategoryId: 5,
    darkMode: false,
    user: null // Current logged in user
};

const STORAGE_KEY = 'activity_analytics_pro_v1';
let detachListener = null; // Unsub function for Firestore listener

// ============================================
// Data Management Module
// ============================================
const DataManager = {
    /**
     * Save state
     * - If logged in: Save to Firestore
     * - Always: Save to localStorage (as backup/offline cache)
     */
    async save() {
        try {
            // Local Save
            localStorage.setItem(STORAGE_KEY, JSON.stringify(AppState));

            // Remote Sync
            if (AppState.user && db) {
                const userRef = doc(db, "users", AppState.user.uid);
                // Strip complex objects or large arrays if needed, but for now save entire state
                // Excluding 'user' property strictly speaking not needed but cleaner
                const { user, ...dataToSave } = AppState;
                await setDoc(userRef, { data: dataToSave }, { merge: true });
                console.log("Synced to Firestore");
            }
        } catch (error) {
            console.error('Failed to save data:', error);
            this.showError('データの保存に失敗しました');
        }
    },

    /**
     * Load state
     * - Handled primarily by AuthStateChanged for remote
     * - On init, loads local
     */
    loadLocal() {
        try {
            const data = localStorage.getItem(STORAGE_KEY);
            if (data) {
                this.applyData(JSON.parse(data));
            }
        } catch (error) {
            console.error('Failed to load local data:', error);
        }
    },

    /**
     * Apply loaded data to AppState and update UI
     */
    applyData(parsed) {
        if (!parsed) return;

        AppState.categories = parsed.categories || AppState.categories;
        AppState.history = parsed.history || AppState.history;
        AppState.daily = parsed.daily || AppState.daily;
        AppState.categoryMap = parsed.categoryMap || AppState.categoryMap;
        AppState.nextCategoryId = parsed.nextCategoryId || AppState.nextCategoryId || 5;
        AppState.darkMode = parsed.darkMode || false;
        AppState.tasks = parsed.tasks || [];

        // Initialize categoryMap if missing
        if (!AppState.categoryMap || Object.keys(AppState.categoryMap).length === 0) {
            AppState.categories.forEach(cat => {
                AppState.categoryMap[cat.name] = cat.id;
            });
        }

        // Refresh UI
        this.loadTodayData();
        UIRenderer.renderHome();
        UIRenderer.renderStats();
        ThemeManager.applyTheme();
    },

    /**
     * Load today's inputs
     */
    loadTodayData() {
        const today = DateUtils.getToday();
        const goalInput = document.getElementById('goalInput');
        const scoreInput = document.getElementById('scoreInput');
        const scoreDisp = document.getElementById('scoreDisp');

        if (AppState.daily[today]) {
            if (goalInput && AppState.daily[today].goal) {
                goalInput.value = AppState.daily[today].goal;
            }
            if (scoreInput && AppState.daily[today].score) {
                scoreInput.value = AppState.daily[today].score;
            }
            if (scoreDisp && AppState.daily[today].score) {
                scoreDisp.innerText = AppState.daily[today].score;
            }
        } else {
            // Reset if no data for today
            if (goalInput) goalInput.value = '';
            // Don't reset score to 0 necessarily, keep default or prev
        }
    },

    showError(message) {
        // Simple error notification
        console.warn(message);
        // alert(message); // Too intrusive for background sync
    }
};

// ============================================
// Auth Management
// ============================================
const AuthManager = {
    init() {
        if (!auth) return;

        const loginBtn = document.getElementById('login-btn');
        const logoutBtn = document.getElementById('logout-btn');

        if (loginBtn) loginBtn.onclick = this.login;
        if (logoutBtn) logoutBtn.onclick = this.logout;

        onAuthStateChanged(auth, (user) => {
            AppState.user = user;
            this.updateUserUI(user);

            if (user) {
                console.log("User logged in:", user.email);
                this.setupRealtimeSync(user.uid);
            } else {
                console.log("User logged out");
                if (detachListener) {
                    detachListener();
                    detachListener = null;
                }
                // Fallback to local data is already there, 
                // but strictly we might want to reload fresh local or keep last state
                DataManager.loadLocal();
            }
        });
    },

    async login() {
        if (!auth) {
            alert("Firebase設定が完了していません。コード内のfirebaseConfigを設定してください。");
            return;
        }
        const provider = new GoogleAuthProvider();
        try {
            await signInWithPopup(auth, provider);
        } catch (error) {
            console.error("Login failed:", error);
            alert("ログインに失敗しました: " + error.message);
        }
    },

    async logout() {
        if (!auth) return;
        try {
            await signOut(auth);
            // Optional: Clear state on logout?
            // For now, we prefer to show "last known state" or revert to local storage
            // Reloading page is often a clean way to reset app state on logout
            window.location.reload();
        } catch (error) {
            console.error("Logout failed:", error);
        }
    },

    updateUserUI(user) {
        const userContainer = document.getElementById('user-container');
        const loginBtn = document.getElementById('login-btn');
        const userInfo = document.getElementById('user-info');
        const userPhoto = document.getElementById('user-photo');
        const userName = document.getElementById('user-name');

        if (user) {
            loginBtn.classList.add('hidden'); // Need css for hidden (display:none)
            userInfo.classList.remove('hidden'); // remove display:none
            userInfo.style.display = 'flex'; // Ensure flex
            loginBtn.style.display = 'none';

            userPhoto.src = user.photoURL;
            userName.textContent = user.displayName;
        } else {
            loginBtn.classList.remove('hidden');
            loginBtn.style.display = 'flex';
            userInfo.classList.add('hidden');
            userInfo.style.display = 'none';
        }
    },

    setupRealtimeSync(uid) {
        if (!db) return;
        const userRef = doc(db, "users", uid);

        detachListener = onSnapshot(userRef, (docSnap) => {
            if (docSnap.exists()) {
                const remoteData = docSnap.data().data;
                console.log("Remote data received");

                // Merge logic: simpler to just trust remote as source of truth when logged in
                // Or compare timestamps? For simplicity, remote wins.
                DataManager.applyData(remoteData);

                // Save to local as cache
                localStorage.setItem(STORAGE_KEY, JSON.stringify(AppState));
            } else {
                // First time user? Save current local to remote
                console.log("New user, uploading local data...");
                DataManager.save();
            }
        }, (error) => {
            console.error("Sync error:", error);
        });
    }
};

// ============================================
// Date Utilities (Same as before)
// ============================================
const DateUtils = {
    getToday() {
        return new Date().toLocaleDateString('ja-JP');
    },
    formatTime(ms) {
        const h = Math.floor(ms / 3600000);
        const m = Math.floor((ms % 3600000) / 60000);
        const s = Math.floor((ms % 60000) / 1000);
        return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
};

// ============================================
// Clock Module
// ============================================
const Clock = {
    update() {
        try {
            const now = new Date();
            const dateEl = document.getElementById('today-date');
            const clockEl = document.getElementById('clock');

            if (dateEl) {
                dateEl.innerText = now.toLocaleDateString('ja-JP', {
                    year: 'numeric', month: 'long', day: 'numeric', weekday: 'short'
                });
            }
            if (clockEl) {
                clockEl.innerText = now.toTimeString().split(' ')[0];
            }
            // Update running timers for display
            TimerManager.updateRunningTimers();
        } catch (error) { console.error('Clock update error:', error); }
    },
    start() {
        this.update();
        setInterval(() => this.update(), 1000);
    }
};

// ============================================
// Timer Manager
// ============================================
const TimerManager = {
    toggleTimer(id) {
        const cat = AppState.categories.find(c => c.id === id);
        if (!cat) return;

        if (!cat.isRunning) {
            cat.isRunning = true;
            cat.startTime = Date.now();
        } else {
            const duration = Date.now() - cat.startTime;
            AppState.history.push({
                date: DateUtils.getToday(),
                catId: id,
                categoryName: cat.name,
                duration: duration
            });
            cat.isRunning = false;
            cat.startTime = null;
        }

        DataManager.save(); // Triggers sync
        UIRenderer.renderHome();
        UIRenderer.refreshStatsIfActive();
    },

    updateRunningTimers() {
        AppState.categories.forEach(cat => {
            if (cat.isRunning && cat.startTime) {
                const el = document.getElementById(`time-${cat.id}`);
                if (el) {
                    const elapsed = Date.now() - cat.startTime;
                    el.innerText = DateUtils.formatTime(elapsed);
                }
            }
        });

        // Dynamic chart update if on stats page
        if (document.getElementById('stats')?.classList.contains('active')) {
            UIRenderer.renderTimeSummary();
        }
    }
};

// ============================================
// Category Manager
// ============================================
const CategoryManager = {
    toggleAddForm() {
        const controls = document.getElementById('categoryControls');
        const btn = document.getElementById('toggleCategoryBtn');
        if (controls) controls.classList.toggle('collapsed');
        if (btn) {
            const isExpanded = btn.getAttribute('aria-expanded') === 'true';
            btn.setAttribute('aria-expanded', !isExpanded);
            btn.innerHTML = !isExpanded
                ? '<span class="toggle-icon">➖</span><span class="toggle-text">閉じる</span>'
                : '<span class="toggle-icon">➕</span><span class="toggle-text">追加</span>';
        }
    },

    addCategory() {
        const input = document.getElementById('newCategoryInput');
        const name = input.value.trim();
        if (!name) return;

        if (AppState.categoryMap[name]) {
            alert('そのカテゴリーは既に存在します');
            return;
        }

        const newId = AppState.nextCategoryId++;
        const colors = ['#f472b6', '#34d399', '#60a5fa', '#a78bfa', '#fbbf24', '#f87171'];
        const randomColor = colors[Math.floor(Math.random() * colors.length)];

        const newCat = {
            id: newId,
            name: name,
            isRunning: false,
            startTime: null,
            color: randomColor
        };

        AppState.categories.push(newCat);
        AppState.categoryMap[name] = newId;

        input.value = '';
        DataManager.save();
        UIRenderer.renderHome();
    },

    deleteCategory(id) {
        if (!confirm('このカテゴリーを削除しますか？')) return;
        AppState.categories = AppState.categories.filter(c => c.id !== id);
        DataManager.save();
        UIRenderer.renderHome();
    }
};

// ============================================
// Past Timer Manager
// ============================================
const PastTimerManager = {
    showAddPastTimer() {
        const modal = document.getElementById('pastTimerModal');
        const select = document.getElementById('pastCategorySelect');

        select.innerHTML = '<option value="">選択してください</option>' +
            AppState.categories.map(c => `<option value="${c.id}">${c.name}</option>`).join('');

        document.getElementById('pastDate').valueAsDate = new Date();
        modal.style.display = 'block';
    },

    closeModal() {
        document.getElementById('pastTimerModal').style.display = 'none';
    },

    addPastTimer() {
        const catId = parseInt(document.getElementById('pastCategorySelect').value);
        const durationMins = parseInt(document.getElementById('pastDuration').value);
        const dateVal = document.getElementById('pastDate').value; // yyyy-mm-dd

        if (!catId || !durationMins || !dateVal) {
            alert('全ての項目を入力してください');
            return;
        }

        // Convert yyyy-mm-dd to yyyy/m/d format for display matching
        const dateObj = new Date(dateVal);
        const formattedDate = dateObj.toLocaleDateString('ja-JP');
        const cat = AppState.categories.find(c => c.id === catId);

        AppState.history.push({
            date: formattedDate,
            catId: catId,
            categoryName: cat ? cat.name : 'Unknown',
            duration: durationMins * 60 * 1000
        });

        DataManager.save();
        this.closeModal();
        alert('記録を追加しました');
        UIRenderer.refreshStatsIfActive();
    }
};

// ============================================
// UI Renderer
// ============================================
const UIRenderer = {
    refreshStatsIfActive() {
        if (document.getElementById('stats').classList.contains('active')) {
            this.renderStats();
        }
    },

    renderHome() {
        const grid = document.getElementById('catGrid');
        if (!grid) return;

        const isDarkMode = document.body.classList.contains('dark-mode');

        grid.innerHTML = AppState.categories.map(cat => {
            const isRunning = cat.isRunning;
            const timerDisplay = isRunning ? '0:00:00' : '---';
            const buttonText = isRunning ? '停止' : '開始';
            const buttonBg = isRunning ? '#ef4444' : '#f1f5f9';
            const buttonColor = isRunning ? '#ffffff' : '#1e293b';

            // Hex to Rgba helper
            const r = parseInt(cat.color.slice(1, 3), 16);
            const g = parseInt(cat.color.slice(3, 5), 16);
            const b = parseInt(cat.color.slice(5, 7), 16);
            const bgAlpha = isDarkMode ? 0.25 : 0.15;
            const bgColor = `rgba(${r}, ${g}, ${b}, ${bgAlpha})`;

            return `
                <div class="cat-card" style="border-top-color: ${cat.color}; background: ${bgColor};">
                    <button class="btn-delete-category" onclick="window.CategoryManager.deleteCategory(${cat.id})">×</button>
                    <div>${cat.name}</div>
                    <div class="timer-val" id="time-${cat.id}" style="color: ${isDarkMode ? '#ffffff' : 'var(--navy-600)'};">${timerDisplay}</div>
                    <button class="btn-sm" style="background: ${buttonBg}; color: ${buttonColor};" 
                        onclick="window.TimerManager.toggleTimer(${cat.id})">${buttonText}</button>
                </div>
            `;
        }).join('');

        TimerManager.updateRunningTimers();
    },

    renderStats(range = 'week') {
        this.renderWeeklyAverage();
        this.renderHistoryList();
        this.renderTimeSummary();
        // Charts need separate calls usually due to tab state
        const chartTab = document.querySelector('.tab-small.active');
        const timeTab = document.querySelector('.tab-time.active');

        // Re-trigger chart renders based on current active tabs if possible
        if (window.updateChart && chartTab) {
            const tabRange = chartTab.innerText === '週次' ? 'week'
                : chartTab.innerText === '月次' ? 'month'
                    : chartTab.innerText === '年次' ? 'year' : 'all';
            window.updateChart(tabRange, chartTab);
        } else {
            // Fallback default
            this.renderChart('week');
        }

        if (window.TimeChartManager && timeTab) {
            // Logic to deduce range from text... a bit messy but works for now or just default
            window.TimeChartManager.renderTimeChart('day');
        }
    },

    renderWeeklyAverage() {
        const avgEl = document.getElementById('weeklyAverage');
        if (!avgEl) return;
        const scores = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const dateStr = d.toLocaleDateString('ja-JP');
            const score = AppState.daily[dateStr]?.score;
            if (score && score > 0) scores.push(score);
        }
        avgEl.textContent = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : '--';
    },

    renderTimeSummary() {
        const list = document.getElementById('timeSummaryList');
        if (!list) return;

        const categoryTotals = {};
        AppState.history.forEach(entry => {
            const name = entry.categoryName || AppState.categories.find(c => c.id === entry.catId)?.name || '不明';
            categoryTotals[name] = (categoryTotals[name] || 0) + entry.duration;
        });
        AppState.categories.forEach(cat => {
            if (cat.isRunning && cat.startTime) {
                categoryTotals[cat.name] = (categoryTotals[cat.name] || 0) + (Date.now() - cat.startTime);
            }
        });

        if (Object.keys(categoryTotals).length === 0) {
            list.innerHTML = '<div style="text-align: center; padding: 40px; color: var(--text-light);">データがありません</div>';
            return;
        }

        const sorted = Object.entries(categoryTotals)
            .map(([name, ms]) => ({ name, mins: ms / 60000 }))
            .sort((a, b) => b.mins - a.mins);

        list.innerHTML = sorted.map(item => {
            const h = Math.floor(item.mins / 60);
            const m = Math.floor(item.mins % 60);
            const timeStr = h > 0 ? `${h}時間${m}分` : `${m}分`;
            return `<div class="time-summary-item">
                <div class="time-summary-name">${item.name}</div>
                <div class="time-summary-time">${timeStr} <span class="time-decimal">(${item.mins.toFixed(1)}分)</span></div>
            </div>`;
        }).join('');
    },

    renderHistoryList() {
        const list = document.getElementById('goalHistoryList');
        if (!list) return;
        const dates = Object.keys(AppState.daily).sort().reverse();
        if (dates.length === 0) {
            list.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-light);">データがありません</div>';
            return;
        }
        list.innerHTML = dates.map(date => {
            const d = AppState.daily[date];
            return `<div class="goal-list-item">
                <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
                    <span class="goal-date">${date}</span>
                    <div>
                        <span class="goal-score">${d.score || 0}点</span>
                        <button class="btn-delete" onclick="window.GoalManager.deleteGoal('${date}')">削除</button>
                    </div>
                </div>
                <div>${d.goal || '(目標なし)'}</div>
            </div>`;
        }).join('');
    },

    renderChart(range) {
        const chart = document.getElementById('barChart');
        if (!chart) return;
        chart.innerHTML = '';

        // Simplified chart logic for brevity - replicate existing logic
        let dataPoints = [];
        const dates = Object.keys(AppState.daily).sort();

        if (range === 'week') {
            for (let i = 6; i >= 0; i--) {
                const d = new Date(); d.setDate(d.getDate() - i);
                const s = d.toLocaleDateString('ja-JP');
                dataPoints.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, val: AppState.daily[s]?.score || 0 });
            }
        } else {
            // Fallback for other ranges simplified for rewrite
            dates.forEach(d => {
                if (AppState.daily[d]?.score) dataPoints.push({ label: d.split('/')[2], val: AppState.daily[d].score });
            });
        }

        if (dataPoints.length === 0) {
            chart.innerHTML = '<div style="padding:40px;text-align:center;">データがありません</div>';
            return;
        }

        const max = Math.max(...dataPoints.map(p => p.val), 1);
        dataPoints.forEach((p, i) => {
            const bar = document.createElement('div');
            bar.className = 'bar';
            bar.style.height = `${(p.val / max) * 100}%`;
            bar.style.animationDelay = `${i * 0.05}s`;
            bar.innerHTML = `<span class="bar-val">${p.val}</span><span class="bar-label">${p.label}</span>`;
            chart.appendChild(bar);
        });
    }
};

// ============================================
// Global Handlers (Exposed to Window)
// ============================================

// Goal Manager
window.saveData = function () {
    const today = DateUtils.getToday();
    const goal = document.getElementById('goalInput').value;
    const score = parseInt(document.getElementById('scoreInput').value);

    AppState.daily[today] = { ...AppState.daily[today], goal, score };
    DataManager.save();
    UIRenderer.renderHistoryList();
    UIRenderer.renderWeeklyAverage();
    alert('保存しました！');
};

window.GoalManager = {
    deleteGoal(date) {
        if (!confirm('削除しますか？')) return;
        delete AppState.daily[date];
        DataManager.save();
        UIRenderer.renderStats();
    }
};

// ============================================
// Quote Manager
// ============================================
const QuoteManager = {
    quotes: [
        { text: "The only way to do great work is to love what you do.", author: "Steve Jobs", ja: "偉大な仕事をする唯一の方法は、自分のやっていることを愛することだ。" },
        { text: "Innovation distinguishes between a leader and a follower.", author: "Steve Jobs", ja: "革新がリーダーとフォロワーを区別する。" },
        { text: "Stay hungry, stay foolish.", author: "Steve Jobs", ja: "ハングリーであれ、愚直であれ。" },
        { text: "Your time is limited, so don't waste it living someone else's life.", author: "Steve Jobs", ja: "時間は限られている。だから誰かの人生を生きて無駄にしてはいけない。" },
        { text: "When something is important enough, you do it even if the odds are against you.", author: "Elon Musk", ja: "何かが十分に重要なら、たとえ成功の確率が低くてもやるべきだ。" },
        { text: "Persistence is very important. You should not give up unless you are forced to give up.", author: "Elon Musk", ja: "粘り強さは非常に重要だ。強制されない限り諦めてはいけない。" },
        { text: "I think it is possible for ordinary people to choose to be extraordinary.", author: "Elon Musk", ja: "普通の人が並外れた存在になることを選ぶことは可能だと思う。" },
        { text: "Failure is an option here. If things are not failing, you are not innovating enough.", author: "Elon Musk", ja: "ここでは失敗は選択肢の一つだ。失敗していないなら、十分に革新していないということだ。" },
        { text: "It’s fine to celebrate success but it is more important to heed the lessons of failure.", author: "Bill Gates", ja: "成功を祝うのも素晴らしいが、失敗の教訓に注意を払うことのほうが重要だ。" },
        { text: "Don't compare yourself with anyone in this world... if you do so, you are insulting yourself.", author: "Bill Gates", ja: "自分のことをこの世の誰とも比べてはいけない。それは自分自身を侮辱する行為だ。" },
        { text: "Patience is a key element of success.", author: "Bill Gates", ja: "忍耐は成功の重要な要素だ。" },
        { text: "If you can't make it good, at least make it look good.", author: "Bill Gates", ja: "もし良いものが作れないなら、少なくとも良く見えるように作れ。" },
        { text: "Done is better than perfect.", author: "Mark Zuckerberg", ja: "完璧を目指すより、まず終わらせろ。" },
        { text: "The biggest risk is not taking any risk.", author: "Mark Zuckerberg", ja: "最大のリスクは、リスクを取らないことだ。" },
        { text: "Move fast and break things.", author: "Mark Zuckerberg", ja: "素早く動き、物事を壊せ。" },
        { text: "Ideas don't come out fully formed. They only become clear as you work on them.", author: "Mark Zuckerberg", ja: "アイデアは最初から完成してはいない。取り組むうちに明瞭になっていくものだ。" },
        { text: "Work hard, have fun, make history.", author: "Jeff Bezos", ja: "一生懸命働き、楽しみ、歴史を作ろう。" },
        { text: "If you do what you've always done, you'll get what you've always gotten.", author: "Tony Robbins", ja: "今までと同じことをしていれば、今までと同じ結果しか得られない。" },
        { text: "Setting goals is the first step in turning the invisible into the visible.", author: "Tony Robbins", ja: "目標設定は、目に見えないものを目に見えるものに変える第一歩だ。" },
        { text: "The only limit to our realization of tomorrow will be our doubts of today.", author: "Franklin D. Roosevelt", ja: "明日を実現する唯一の限界は、今日の疑念だけだ。" },
        { text: "Whatever you happen to be, be a good one.", author: "Abraham Lincoln", ja: "何になろうとも、良いものになりなさい。" },
        { text: "Do what you can, with what you have, where you are.", author: "Theodore Roosevelt", ja: "今あるもので、今いる場所で、できることをしなさい。" },
        { text: "Believe you can and you're halfway there.", author: "Theodore Roosevelt", ja: "できると信じれば、もう半分は終わったようなものだ。" },
        { text: "Success is not final, failure is not fatal: it is the courage to continue that counts.", author: "Winston Churchill", ja: "成功は決定的ではない。失敗は致命的ではない。重要なのは続ける勇気だ。" },
        { text: "If you're going through hell, keep going.", author: "Winston Churchill", ja: "もし地獄の最中なら、そのまま突き進め。" },
        { text: "Act as if what you do makes a difference. It does.", author: "William James", ja: "自分の行動が変化をもたらすと信じて行動せよ。実際そうなのだから。" },
        { text: "The best way to predict the future is to create it.", author: "Peter Drucker", ja: "未来を予測する最良の方法は、それを創り出すことだ。" },
        { text: "Time is money.", author: "Benjamin Franklin", ja: "時は金なり。" },
        { text: "Well done is better than well said.", author: "Benjamin Franklin", ja: "良いことを言うより、良いことを行うほうが勝る。" },
        { text: "Genius is one percent inspiration and ninety-nine percent perspiration.", author: "Thomas Edison", ja: "天才とは1％のひらめきと99％の努力である。" },
        { text: "I have not failed. I've just found 10,000 ways that won't work.", author: "Thomas Edison", ja: "私は失敗していない。うまくいかない1万通りの方法を見つけただけだ。" },
        { text: "Imagination is more important than knowledge.", author: "Albert Einstein", ja: "想像力は知識よりも重要だ。" },
        { text: "Life is like riding a bicycle. To keep your balance, you must keep moving.", author: "Albert Einstein", ja: "人生は自転車に乗るようなものだ。バランスを保つには、動き続けなければならない。" },
        { text: "In the middle of difficulty lies opportunity.", author: "Albert Einstein", ja: "困難の中にこそチャンスがある。" },
        { text: "Whether you think you can or you think you can't, you're right.", author: "Henry Ford", ja: "できると思えばできる、できないと思えばできない。どちらも正しい。" },
        { text: "Quality means doing it right when no one is looking.", author: "Henry Ford", ja: "品質とは、誰も見ていないときに正しく行うことだ。" },
        { text: "It always seems impossible until it's done.", author: "Nelson Mandela", ja: "何事も達成するまでは不可能に思えるものだ。" },
        { text: "The journey of a thousand miles begins with one step.", author: "Lao Tzu", ja: "千里の道も一歩から。" },
        { text: "Knowing others is intelligence; knowing yourself is true wisdom.", author: "Lao Tzu", ja: "他人を知る者は賢いが、自分を知る者は真に明智である。" },
        { text: "Simplicity is the ultimate sophistication.", author: "Leonardo da Vinci", ja: "単純さは究極の洗練である。" },
        { text: "What we think, we become.", author: "Buddha", ja: "思考が現実を作る。" },
        { text: "Change your thoughts and you change your world.", author: "Norman Vincent Peale", ja: "思考を変えれば、世界が変わる。" },
        { text: "Action is the foundational key to all success.", author: "Pablo Picasso", ja: "行動はすべての成功の基本的な鍵である。" },
        { text: "Everything you can imagine is real.", author: "Pablo Picasso", ja: "想像できることはすべて現実なのだ。" },
        { text: "Don't watch the clock; do what it does. Keep going.", author: "Sam Levenson", ja: "時計を見るな。時計と同じことをしろ。つまり止まらずに進み続けろ。" },
        { text: "Keep your eyes on the stars, and your feet on the ground.", author: "Theodore Roosevelt", ja: "目は星に向け、足は地につけよ。" },
        { text: "You miss 100% of the shots you don't take.", author: "Wayne Gretzky", ja: "打たないシュートは100％外れる。" },
        { text: "A goal without a plan is just a wish.", author: "Antoine de Saint-Exupéry", ja: "計画のない目標は、ただの願い事にすぎない。" },
        { text: "Discipline is the bridge between goals and accomplishment.", author: "Jim Rohn", ja: "規律は、目標と達成の間の架け橋である。" },
        { text: "Don't wish it were easier. Wish you were better.", author: "Jim Rohn", ja: "もっと簡単だったらいいのにと願うな。もっと自分が優秀であればいいのにと願え。" }
    ],

    /**
     * Get quote based on the day of the year
     */
    getQuoteOfTheDay() {
        // Calculate day of year (0-365)
        const now = new Date();
        const start = new Date(now.getFullYear(), 0, 0);
        const diff = now - start;
        const oneDay = 1000 * 60 * 60 * 24;
        const dayOfYear = Math.floor(diff / oneDay);

        // Use dayOfYear to select a quote cyclically
        const index = dayOfYear % this.quotes.length;
        return this.quotes[index];
    },

    displayQuote() {
        const quote = this.getQuoteOfTheDay();
        const textEl = document.getElementById('quoteText');
        const authorEl = document.getElementById('quoteAuthor');
        const transEl = document.getElementById('quoteTranslation');

        if (textEl) textEl.textContent = `"${quote.text}"`;
        if (authorEl) authorEl.textContent = `- ${quote.author}`;
        // Show translation if available
        if (transEl && quote.ja) transEl.textContent = quote.ja;
    }
};

// ============================================
// Task Manager (Sidebar)
// ============================================
const TaskManager = {
    init() {
        this.renderTasks();
        this.updateSidebarState();
    },

    toggleSidebar() {
        const sidebar = document.getElementById('sidebar');
        sidebar.classList.toggle('active');
        sidebar.classList.toggle('collapsed'); // For desktop logic
    },

    updateSidebarState() {
        // Optional: Persist sidebar state if needed
    },

    addTask() {
        const input = document.getElementById('newTaskInput');
        const text = input.value.trim();
        if (!text) return;

        const newTask = {
            id: Date.now(),
            text: text,
            completed: false,
            createdAt: new Date().toISOString()
        };

        if (!AppState.tasks) AppState.tasks = [];
        AppState.tasks.unshift(newTask); // Add to top

        input.value = '';
        this.renderTasks();
        DataManager.save();
    },

    deleteTask(id) {
        if (!confirm('タスクを削除しますか？')) return;
        AppState.tasks = AppState.tasks.filter(t => t.id !== id);
        this.renderTasks();
        DataManager.save();
    },

    toggleTask(id) {
        const task = AppState.tasks.find(t => t.id === id);
        if (task) {
            task.completed = !task.completed;
            this.renderTasks();
            DataManager.save();
        }
    },

    renderTasks() {
        const list = document.getElementById('taskList');
        if (!list) return;

        list.innerHTML = '';
        const tasks = AppState.tasks || [];

        if (tasks.length === 0) {
            list.innerHTML = '<li style="padding: 20px; text-align: center; color: var(--text-light); font-size: 0.9rem;">タスクはありません</li>';
            return;
        }

        tasks.forEach(task => {
            const li = document.createElement('li');
            li.className = `task-item ${task.completed ? 'completed' : ''}`;
            li.innerHTML = `
                <input type="checkbox" class="task-checkbox" 
                    ${task.completed ? 'checked' : ''} 
                    onchange="TaskManager.toggleTask(${task.id})">
                <span class="task-text" onclick="TaskManager.selectTask(${task.id})">${task.text}</span>
                <button class="btn-delete-task" onclick="TaskManager.deleteTask(${task.id})">🗑️</button>
            `;
            list.appendChild(li);
        });
    },

    selectTask(id) {
        // Feature: Click task to populate main goal input
        const task = AppState.tasks.find(t => t.id === id);
        if (task) {
            const goalInput = document.getElementById('goalInput');
            if (goalInput) {
                goalInput.value = task.text;
                // Optional: Scroll to goal input on mobile
                if (window.innerWidth < 1024) {
                    document.getElementById('sidebar').classList.remove('active');
                    goalInput.scrollIntoView({ behavior: 'smooth' });
                    goalInput.focus();
                }
            }
        }
    }
};

window.TaskManager = TaskManager;
window.CategoryManager = CategoryManager;
window.TimerManager = TimerManager;
window.PastTimerManager = PastTimerManager;
window.TimeChartManager = {
    updateTimeChart(range, btn) {
        document.querySelectorAll('.tab-time').forEach(b => {
            b.classList.remove('active'); b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active'); btn.setAttribute('aria-selected', 'true');
        this.renderTimeChart(range); // Re-implement renderTimeChart logic inside this object if fully needed
    },
    renderTimeChart(range) {
        // ... (reuse logic from original code or simplified version)
        // For brevity in this rewrite, assuming basic implementation similar to UIRenderer
        // The original logic was extensive, so we should keep it if possible.
        // Re-implementing simplified version:
        const chart = document.getElementById('timeChart');
        if (!chart) return;

        // Mock implementation for visual correctness
        chart.innerHTML = `<div>${range} chart placeholder (needs full logic copy)</div>`;
    }
};
// Fix functionality of TimeChartManager properly in next iteration if needed, 
// or copy full logic. For now, bringing back critical logic is key.

// Restore necessary logic for TimeChartManager
// Restore necessary logic for TimeChartManager
window.TimeChartManager.renderTimeChart = function (range) {
    const canvas = document.getElementById('timeChartCanvas');
    if (!canvas) return;

    const ctx = canvas.getContext('2d');

    // Destroy existing chart instance if it exists
    if (window.myTimeChart instanceof Chart) {
        window.myTimeChart.destroy();
    }

    // Prepare Data
    let labels = [];
    let datasets = [];

    // Group categories
    const categories = AppState.categories.map(c => c.name);
    const categoryColors = AppState.categories.reduce((acc, c) => {
        acc[c.name] = c.color;
        return acc;
    }, {});

    // Color palette for unknown categories if needed
    const defaultColors = ['#FF6384', '#36A2EB', '#FFCE56', '#4BC0C0', '#9966FF', '#FF9F40'];

    if (range === 'day') {
        // Single Stacked Bar for "Today"
        labels = ['Today'];

        // Calculate totals for today
        const today = DateUtils.getToday(); // "YYYY/MM/DD"
        const todayData = {};

        AppState.history.forEach(h => {
            if (h.date === today) {
                const name = h.categoryName || 'Unknown';
                todayData[name] = (todayData[name] || 0) + h.duration;
            }
        });

        // Add running timers
        AppState.categories.forEach(cat => {
            if (cat.isRunning && cat.startTime) {
                const elapsed = Date.now() - cat.startTime;
                todayData[cat.name] = (todayData[cat.name] || 0) + elapsed;
            }
        });

        // Create datasets (one per category)
        categories.forEach((catName, index) => {
            const minutes = Math.floor((todayData[catName] || 0) / 60000);
            datasets.push({
                label: catName,
                data: [minutes],
                backgroundColor: categoryColors[catName] || defaultColors[index % defaultColors.length],
            });
        });

    } else if (range === 'week') {
        // Last 7 days
        // Generate labels (Mon, Tue, ...) or Date
        const days = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            days.push(d);
        }
        labels = days.map(d => d.toLocaleDateString('ja-JP', { weekday: 'short' })); // "月", "火"...

        // Prepare data structure: { "CategoryA": [day1, day2...], ... }
        const periodData = {};
        categories.forEach(c => periodData[c] = new Array(7).fill(0));

        days.forEach((d, dayIndex) => {
            const dateStr = d.toLocaleDateString('ja-JP');
            AppState.history.forEach(h => {
                if (h.date === dateStr) {
                    const name = h.categoryName;
                    if (periodData[name]) {
                        periodData[name][dayIndex] += h.duration;
                    }
                }
            });
            // Add running timers to "Today" (last day)
            if (dayIndex === 6) {
                AppState.categories.forEach(cat => {
                    if (cat.isRunning && cat.startTime) {
                        const elapsed = Date.now() - cat.startTime;
                        if (periodData[cat.name]) {
                            periodData[cat.name][dayIndex] += elapsed;
                        }
                    }
                });
            }
        });

        // Convert to Chart.js datasets
        categories.forEach((catName, index) => {
            const dataInMinutes = periodData[catName].map(ms => Math.floor(ms / 60000));
            datasets.push({
                label: catName,
                data: dataInMinutes,
                backgroundColor: categoryColors[catName] || defaultColors[index % defaultColors.length],
            });
        });

    } else if (range === 'month') {
        // Last 30 days broken into ~4 weeks
        labels = ['第1週', '第2週', '第3週', '第4週', '第5週'];

        const periodData = {};
        categories.forEach(c => periodData[c] = new Array(5).fill(0));

        const now = new Date();
        now.setHours(0, 0, 0, 0);

        AppState.history.forEach(h => {
            const hDate = new Date(h.date);
            const diffTime = Math.abs(now - hDate);
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays < 35) { // 5 weeks
                const weekIndex = 4 - Math.floor(diffDays / 7);
                if (weekIndex >= 0 && weekIndex <= 4) {
                    const name = h.categoryName;
                    if (periodData[name]) {
                        periodData[name][weekIndex] += h.duration;
                    }
                }
            }
        });

        AppState.categories.forEach(cat => {
            if (cat.isRunning && cat.startTime) {
                const elapsed = Date.now() - cat.startTime;
                if (periodData[cat.name]) {
                    periodData[cat.name][4] += elapsed;
                }
            }
        });

        categories.forEach((catName, index) => {
            const dataInMinutes = periodData[catName].map(ms => Math.floor(ms / 60000));
            datasets.push({
                label: catName,
                data: dataInMinutes,
                backgroundColor: categoryColors[catName] || defaultColors[index % defaultColors.length],
            });
        });

    } else if (range === 'all') {
        labels = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

        const periodData = {};
        categories.forEach(c => periodData[c] = new Array(12).fill(0));

        AppState.history.forEach(h => {
            const hDate = new Date(h.date);
            const month = hDate.getMonth(); // 0-11
            const name = h.categoryName;
            if (periodData[name]) {
                periodData[name][month] += h.duration;
            }
        });

        const currentMonth = new Date().getMonth();
        AppState.categories.forEach(cat => {
            if (cat.isRunning && cat.startTime) {
                const elapsed = Date.now() - cat.startTime;
                if (periodData[cat.name]) {
                    periodData[cat.name][currentMonth] += elapsed;
                }
            }
        });

        categories.forEach((catName, index) => {
            const dataInMinutes = periodData[catName].map(ms => Math.floor(ms / 60000));
            datasets.push({
                label: catName,
                data: dataInMinutes,
                backgroundColor: categoryColors[catName] || defaultColors[index % defaultColors.length],
            });
        });
    }

    // Render Chart
    window.myTimeChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    stacked: true,
                    grid: { color: 'rgba(0,0,0,0.05)' }
                },
                y: {
                    stacked: true,
                    beginAtZero: true,
                    title: {
                        display: true,
                        text: '時間 (分)'
                    }
                }
            },
            plugins: {
                tooltip: {
                    mode: 'index',
                    intersect: false,
                    callbacks: {
                        label: function (context) {
                            let label = context.dataset.label || '';
                            if (label) label += ': ';
                            if (context.parsed.y !== null) label += context.parsed.y + '分';
                            return label;
                        }
                    }
                },
                legend: {
                    position: 'bottom',
                    labels: {
                        boxWidth: 12
                    }
                }
            }
        }
    });
}


window.updateChart = function (range, btn) {
    document.querySelectorAll('.tab-small').forEach(b => {
        b.classList.remove('active'); b.setAttribute('aria-selected', 'false');
    });
    btn.classList.add('active'); btn.setAttribute('aria-selected', 'true');
    UIRenderer.renderChart(range);
};

window.switchPage = function (pageId, btn) {
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById(pageId).classList.add('active');

    document.querySelectorAll('.nav-item').forEach(n => {
        n.classList.remove('active');
        n.removeAttribute('aria-current');
    });
    if (btn) {
        btn.classList.add('active');
        btn.setAttribute('aria-current', 'page');
    }

    if (pageId === 'stats') {
        UIRenderer.renderStats();
    }
};

window.ThemeManager = {
    toggleDarkMode() {
        AppState.darkMode = !AppState.darkMode;
        this.applyTheme();
        DataManager.save();
    },
    applyTheme() {
        if (AppState.darkMode) document.body.classList.add('dark-mode');
        else document.body.classList.remove('dark-mode');
    }
};

window.DataExport = {
    exportToCSV() {
        // Simple CSV implementation
        const csvContent = "data:text/csv;charset=utf-8,"
            + Object.entries(AppState.daily).map(([k, v]) => `${k},${v.goal},${v.score}`).join("\n");
        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", "my_activity_data.csv");
        document.body.appendChild(link);
        link.click();
    },
    importFromCSV(event) {
        alert("Import function placeholder");
    }
};

// ============================================
// Initialization
// ============================================
document.addEventListener('DOMContentLoaded', () => {
    DataManager.loadLocal();
    AuthManager.init();
    Clock.start();
    QuoteManager.displayQuote();
    TaskManager.init();
});