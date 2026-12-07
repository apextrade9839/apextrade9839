// =====================================================================
// 1. SAFE STORAGE WRAPPER
// =====================================================================
const SafeStore = (() => {
    const memory = {};
    return {
        get(key) {
            try {
                return localStorage.getItem(key);
            } catch (e) {
                return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
            }
        },
        set(key, val) {
            memory[key] = String(val);
            try {
                localStorage.setItem(key, String(val));
            } catch (e) {}
        },
        remove(key) {
            delete memory[key];
            try {
                localStorage.removeItem(key);
            } catch (e) {}
        }
    };
})();

// =====================================================================
// 2. CONSTANTS, AUDIO ENGINE & INITIAL STATE
// =====================================================================
const MERCHANT_UPI_ID = '983939939@axl';
const MERCHANT_NAME = 'ColorTrade Pro';
const STORAGE_PREFIX = 'apextrade_unified_v8_';
const ACCOUNTS_REGISTRY_KEY = 'apextrade_accounts_v8';
const ACTIVE_PHONE_KEY = 'apextrade_active_phone_v8';
const PENDING_PAYMENTS_KEY = 'apextrade_pending_upi_approvals_v8';
const ADMIN_USERNAME = 'admin';
const ADMIN_PASSCODE = 'APEX9839';
const SOUND_PREF_KEY = 'apextrade_sound_v8';

let adminAuthenticated = false;
let pendingActionAfterLogin = null;

const SoundEngine = (() => {
    let ctx = null;
    let enabled = SafeStore.get(SOUND_PREF_KEY) !== 'false';

    function ensureContext() {
        if (!enabled) return null;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!ctx) ctx = new AudioCtx();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        return ctx;
    }

    function tone(freq, duration = 0.08, type = 'sine', gainPeak = 0.06, delay = 0) {
        try {
            const ac = ensureContext();
            if (!ac) return;
            const now = ac.currentTime + delay;
            const osc = ac.createOscillator();
            const gain = ac.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(freq, now);
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
            osc.connect(gain);
            gain.connect(ac.destination);
            osc.start(now);
            osc.stop(now + duration + 0.02);
        } catch (e) {}
    }

    return {
        click() { tone(620, 0.05, 'triangle', 0.045); },
        tick() { tone(880, 0.045, 'sine', 0.05); },
        win() {
            tone(523.25, 0.12, 'triangle', 0.07, 0);
            tone(659.25, 0.12, 'triangle', 0.07, 0.1);
            tone(783.99, 0.22, 'triangle', 0.08, 0.2);
        },
        isEnabled() { return enabled; },
        toggle() {
            enabled = !enabled;
            SafeStore.set(SOUND_PREF_KEY, String(enabled));
            if (enabled) tone(700, 0.08, 'sine', 0.05);
            return enabled;
        }
    };
})();

function syncSoundUi() {
    const on = SoundEngine.isEnabled();
    const icon = document.getElementById('soundIcon');
    if (icon) icon.className = on ? 'fa-solid fa-volume-high text-[#00e599] text-xs' : 'fa-solid fa-volume-xmark text-slate-500 text-xs';
}

function toggleSound() {
    SoundEngine.toggle();
    syncSoundUi();
}

function getNumberMeta(num) {
    const n = Number(num);
    if (n === 0) return { num: 0, colours: ['Red', 'Violet'], primaryColour: 'Violet', size: 'Small', ballClass: 'ball-red-violet' };
    if (n === 5) return { num: 5, colours: ['Green', 'Violet'], primaryColour: 'Violet', size: 'Big', ballClass: 'ball-green-violet' };
    if ([1, 3, 7, 9].includes(n)) return { num: n, colours: ['Green'], primaryColour: 'Green', size: n >= 5 ? 'Big' : 'Small', ballClass: 'ball-green' };
    return { num: n, colours: ['Red'], primaryColour: 'Red', size: n >= 5 ? 'Big' : 'Small', ballClass: 'ball-red' };
}

function createSeedHistory() {
    const seedNums = [7, 2, 5, 9, 4, 0, 8, 3, 6, 1, 5, 7, 2, 9, 4];
    return seedNums.map((num, idx) => {
        const meta = getNumberMeta(num);
        return {
            period: String(202612070001 + idx),
            number: num,
            colours: meta.colours,
            primaryColour: meta.primaryColour,
            size: meta.size,
            settledAt: 'Settled'
        };
    });
}

const INITIAL_STATE = {
    balance: 0,
    firstDepositClaimed: false,
    totalDeposited: 0,
    totalBonusReceived: 0,
    totalWithdrawn: 0,
    periodCounter: 16,
    history: createSeedHistory(),
    bets: [],
    transactions: []
};

let currentPhone = SafeStore.get(ACTIVE_PHONE_KEY) || '';
let state = currentPhone ? loadUserState(currentPhone) : JSON.parse(JSON.stringify(INITIAL_STATE));
let pendingApprovals = loadPendingApprovals();
let roundSeconds = 30;
let qrExpirySeconds = 300;
let qrTimerInterval = null;
let withdrawMethod = 'UPI';
let activeSlip = { category: 'Colour', selection: 'Green', payout: 2, unit: 10, qty: 1 };
let activeHistoryTab = 'game';

function loadAccountsRegistry() {
    try {
        const raw = SafeStore.get(ACCOUNTS_REGISTRY_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
}

function saveAccountsRegistry(registry) {
    SafeStore.set(ACCOUNTS_REGISTRY_KEY, JSON.stringify(registry));
}

function getUserStorageKey(phone) {
    return `${STORAGE_PREFIX}${phone}`;
}

function loadUserState(phone) {
    try {
        const saved = SafeStore.get(getUserStorageKey(phone));
        if (saved) return JSON.parse(saved);
    } catch (e) {}
    return JSON.parse(JSON.stringify(INITIAL_STATE));
}

function saveAppState() {
    if (!currentPhone) return;
    SafeStore.set(getUserStorageKey(currentPhone), JSON.stringify(state));
}

function resetDemoState() {
    SoundEngine.click();
    state = JSON.parse(JSON.stringify(INITIAL_STATE));
    roundSeconds = 30;
    saveAppState();
    renderAll();
    showToast('Reset complete.', 'info');
}

// =====================================================================
// 3. ON-DEMAND LOGIN (ONLY WHEN USER PLAYS, ADDS FUND, OR WITHDRAWS)
// =====================================================================
function isLoggedIn() {
    return Boolean(currentPhone && currentPhone.length === 10);
}

function openLoginModal(afterAction = null) {
    SoundEngine.click();
    pendingActionAfterLogin = typeof afterAction === 'function' ? afterAction : null;
    document.getElementById('otpAuthGate').classList.remove('hidden');
}

function closeLoginModal() {
    SoundEngine.click();
    pendingActionAfterLogin = null;
    document.getElementById('otpAuthGate').classList.add('hidden');
}

function requireLoginBeforeAction(actionFn) {
    if (isLoggedIn()) {
        actionFn();
        return;
    }
    openLoginModal(actionFn);
}

function togglePasswordVisibility() {
    SoundEngine.click();
    const input = document.getElementById('loginPasswordInput');
    const icon = document.getElementById('passwordEyeIcon');
    if (!input || !icon) return;
    if (input.type === 'password') {
        input.type = 'text';
        icon.className = 'fa-solid fa-eye-slash text-xs text-[#00e599]';
    } else {
        input.type = 'password';
        icon.className = 'fa-solid fa-eye text-xs';
    }
}

function syncAuthUi() {
    const phoneLabel = document.getElementById('headerPhoneValue');
    const signOutBtn = document.getElementById('headerSignOutBtn');
    if (isLoggedIn()) {
        phoneLabel.textContent = `+91 ${currentPhone}`;
        signOutBtn.classList.remove('hidden');
    } else {
        phoneLabel.textContent = 'Guest';
        signOutBtn.classList.add('hidden');
    }
}

function simpleLoginUser() {
    SoundEngine.click();
    const rawPhone = (document.getElementById('loginPhoneInput').value || '').replace(/[^0-9]/g, '');
    const password = (document.getElementById('loginPasswordInput').value || '').trim();

    if (rawPhone.length !== 10) {
        showToast('10-digit mobile number daalein.', 'error');
        return;
    }

    if (password.length < 4) {
        showToast('Kam se kam 4 chars ka password daalein.', 'error');
        return;
    }

    const registry = loadAccountsRegistry();
    const existing = registry[rawPhone];

    if (existing) {
        if (existing.password !== password) {
            showToast('Galat password.', 'error');
            return;
        }
    } else {
        registry[rawPhone] = {
            phone: rawPhone,
            password: password,
            createdAt: new Date().toISOString()
        };
        saveAccountsRegistry(registry);
    }

    currentPhone = rawPhone;
    SafeStore.set(ACTIVE_PHONE_KEY, currentPhone);

    state = loadUserState(currentPhone);
    saveAppState();
    syncAuthUi();
    renderAll();

    const callback = pendingActionAfterLogin;
    pendingActionAfterLogin = null;
    document.getElementById('otpAuthGate').classList.add('hidden');

    SoundEngine.win();
    showToast(`Logged in: +91 ${currentPhone}`, 'success');

    if (typeof callback === 'function') {
        setTimeout(() => callback(), 120);
    }
}

function logoutPhoneSession() {
    SoundEngine.click();
    currentPhone = '';
    SafeStore.remove(ACTIVE_PHONE_KEY);
    state = JSON.parse(JSON.stringify(INITIAL_STATE));
    document.getElementById('loginPasswordInput').value = '';
    syncAuthUi();
    renderAll();
    showToast('Signed out.', 'info');
}

// =====================================================================
// 4. ADMIN LOGIN & PAYMENT APPROVAL QUEUE
// =====================================================================
function loadPendingApprovals() {
    try {
        const raw = SafeStore.get(PENDING_PAYMENTS_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        return [];
    }
}

function savePendingApprovals() {
    SafeStore.set(PENDING_PAYMENTS_KEY, JSON.stringify(pendingApprovals));
}

function syncPendingApprovalBadge() {
    const count = pendingApprovals.filter(p => p.status === 'Pending').length;
    const badge = document.getElementById('pendingApprovalBadge');
    const lockIcon = document.getElementById('adminLockBadgeIcon');
    const btnText = document.getElementById('adminApprovalsBtnText');
    if (badge) badge.textContent = count;
    if (lockIcon) lockIcon.className = adminAuthenticated ? 'fa-solid fa-user-shield text-[10px] text-[#00e599]' : 'fa-solid fa-lock text-[10px] text-[#00e599]';
    if (btnText) btnText.textContent = adminAuthenticated ? 'Approvals' : 'Admin';
}

function handleApprovalsButtonClick() {
    SoundEngine.click();
    if (adminAuthenticated) openPendingApprovalsModal();
    else openAdminLoginModal();
}

function openAdminLoginModal() {
    SoundEngine.click();
    document.getElementById('adminUsernameInput').value = '';
    document.getElementById('adminPasscodeInput').value = '';
    document.getElementById('adminLoginModal').classList.remove('hidden');
}

function closeAdminLoginModal() {
    SoundEngine.click();
    document.getElementById('adminLoginModal').classList.add('hidden');
}

function verifyAdminLogin() {
    SoundEngine.click();
    const enteredUser = (document.getElementById('adminUsernameInput').value || '').trim().toLowerCase();
    const enteredPass = (document.getElementById('adminPasscodeInput').value || '').trim();

    if (enteredUser !== ADMIN_USERNAME || enteredPass !== ADMIN_PASSCODE) {
        showToast('Invalid credentials.', 'error');
        return;
    }

    adminAuthenticated = true;
    syncPendingApprovalBadge();
    document.getElementById('adminLoginModal').classList.add('hidden');
    showToast('Admin unlocked.', 'success');
    openPendingApprovalsModal();
}

function lockAdminSession() {
    SoundEngine.click();
    adminAuthenticated = false;
    syncPendingApprovalBadge();
    closePendingApprovalsModal();
    showToast('Admin locked.', 'info');
}

function openPendingApprovalsModal() {
    SoundEngine.click();
    if (!adminAuthenticated) {
        openAdminLoginModal();
        return;
    }
    renderPendingApprovalsList();
    document.getElementById('pendingApprovalsModal').classList.remove('hidden');
}

function closePendingApprovalsModal() {
    SoundEngine.click();
    document.getElementById('pendingApprovalsModal').classList.add('hidden');
}

function renderPendingApprovalsList() {
    const container = document.getElementById('pendingApprovalsList');
    if (!container) return;
    const pendingItems = pendingApprovals.filter(p => p.status === 'Pending');
    const recentReviewed = pendingApprovals.filter(p => p.status !== 'Pending').slice(0, 6);

    if (!pendingItems.length && !recentReviewed.length) {
        container.innerHTML = `<div class="bg-[#080c14] border border-white/10 rounded-2xl p-6 text-center text-xs text-slate-400">Koi pending UTR nahi hai.</div>`;
        return;
    }

    const pendingHtml = pendingItems.length ? pendingItems.map(item => `
        <div class="bg-[#080c14] border border-[#8b5cf6]/35 rounded-2xl p-4 space-y-3">
            <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <div class="flex items-center gap-2">
                        <span class="px-2 py-0.5 rounded-lg bg-[#8b5cf6]/20 text-[#9d73ff] font-mono font-bold text-[10px]">PENDING</span>
                        <span class="font-mono font-extrabold text-xs text-white">+91 ${item.phone}</span>
                    </div>
                    <div class="font-mono text-xs text-slate-300 mt-1.5">
                        UTR: <strong class="text-white select-all">${item.utr}</strong>
                    </div>
                    <div class="text-[11px] text-slate-400 mt-0.5">${item.submittedAt}</div>
                </div>
                <div class="text-right">
                    <div class="text-[10px] text-slate-400">Pay: ${formatINR(item.depositAmount)}</div>
                    <div class="font-mono font-black text-base text-[#00e599]">Credit ${formatINR(item.totalCredit)}</div>
                </div>
            </div>
            <div class="grid grid-cols-2 gap-2.5 pt-1">
                <button onclick="approvePendingPayment('${item.id}')" class="py-2.5 px-3 rounded-xl bg-[#00e599] hover:bg-[#19f0a7] text-slate-950 font-black text-xs transition active:scale-95 flex items-center justify-center gap-1.5">
                    <i class="fa-solid fa-check"></i>
                    <span>Approve</span>
                </button>
                <button onclick="rejectPendingPayment('${item.id}')" class="py-2.5 px-3 rounded-xl bg-[#ff3b6b]/15 hover:bg-[#ff3b6b]/25 border border-[#ff3b6b]/40 text-rose-300 font-extrabold text-xs transition active:scale-95 flex items-center justify-center gap-1.5">
                    <i class="fa-solid fa-xmark"></i>
                    <span>Reject</span>
                </button>
            </div>
        </div>
    `).join('') : `<div class="bg-[#080c14] border border-white/10 rounded-2xl p-4 text-center text-xs text-slate-400">Sab requests clear hain.</div>`;

    const reviewedHtml = recentReviewed.length ? `
        <div class="pt-2 space-y-2">
            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Recent</div>
            ${recentReviewed.map(item => `
                <div class="bg-white/[0.02] border border-white/5 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                        <span class="font-mono font-bold text-slate-200">${item.utr}</span>
                        <span class="text-slate-400 font-mono text-[11px] ml-2">+91 ${item.phone}</span>
                    </div>
                    <div class="flex items-center gap-2">
                        <span class="font-mono font-bold text-white">${formatINR(item.totalCredit)}</span>
                        <span class="px-2 py-0.5 rounded font-mono text-[10px] font-bold ${item.status === 'Approved' ? 'bg-[#00e599]/15 text-[#00e599]' : 'bg-[#ff3b6b]/15 text-rose-300'}">${item.status}</span>
                    </div>
                </div>
            `).join('')}
        </div>
    ` : '';

    container.innerHTML = pendingHtml + reviewedHtml;
}

function approvePendingPayment(requestId) {
    SoundEngine.click();
    const reqItem = pendingApprovals.find(p => p.id === requestId && p.status === 'Pending');
    if (!reqItem) return;

    reqItem.status = 'Approved';
    reqItem.reviewedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    savePendingApprovals();

    const targetState = (reqItem.phone === currentPhone) ? state : loadUserState(reqItem.phone);
    const bonusToApply = (!targetState.firstDepositClaimed && reqItem.bonusAmount > 0) ? reqItem.bonusAmount : 0;
    const finalCredit = Number((reqItem.depositAmount + bonusToApply).toFixed(2));

    targetState.balance = Number((targetState.balance + finalCredit).toFixed(2));
    targetState.totalDeposited = Number((targetState.totalDeposited + reqItem.depositAmount).toFixed(2));
    targetState.totalBonusReceived = Number((targetState.totalBonusReceived + bonusToApply).toFixed(2));
    if (!targetState.firstDepositClaimed && reqItem.depositAmount >= 200) {
        targetState.firstDepositClaimed = true;
    }

    targetState.transactions.unshift({
        id: 'DEP' + reqItem.utr.slice(-6),
        type: bonusToApply > 0 ? 'Deposit + 100% Bonus' : 'UPI Deposit',
        detail: `UTR ${reqItem.utr}`,
        amount: finalCredit,
        status: 'Credited',
        time: reqItem.reviewedAt
    });

    if (reqItem.phone === currentPhone) {
        state = targetState;
        saveAppState();
        renderAll();
    } else {
        SafeStore.set(getUserStorageKey(reqItem.phone), JSON.stringify(targetState));
    }

    syncPendingApprovalBadge();
    renderPendingApprovalsList();
    SoundEngine.win();
    if (bonusToApply > 0) fireWinConfetti();
    showToast(`Approved ${formatINR(finalCredit)} for +91 ${reqItem.phone}`, 'success');
}

function rejectPendingPayment(requestId) {
    SoundEngine.click();
    const reqItem = pendingApprovals.find(p => p.id === requestId && p.status === 'Pending');
    if (!reqItem) return;

    reqItem.status = 'Rejected';
    reqItem.reviewedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    savePendingApprovals();

    if (reqItem.phone === currentPhone) {
        state.transactions.unshift({
            id: 'REJ' + reqItem.utr.slice(-6),
            type: 'Deposit Rejected',
            detail: `UTR ${reqItem.utr}`,
            amount: 0,
            status: 'Rejected',
            time: reqItem.reviewedAt
        });
        saveAppState();
        renderAll();
    }

    syncPendingApprovalBadge();
    renderPendingApprovalsList();
    showToast(`Rejected UTR ${reqItem.utr}`, 'error');
}

// =====================================================================
// 5. LIVE TICKER, TIMER & ROUND SETTLEMENT ENGINE
// =====================================================================
function formatINR(amount) {
    return '₹' + Number(amount || 0).toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function getCurrentPeriodString() {
    return String(202612070000 + state.periodCounter);
}

function renderLiveTicker() {
    const entries = [
        '+91 98****42 won ₹1,840 on Green (2.0x)',
        '+91 87****89 claimed +100% First Bonus (₹500 → ₹1,000)',
        '+91 91****17 hit Number 5 • Violet (4.5x)',
        'UPI Settlement active on 983939939@axl • Min Deposit ₹200',
        '+91 79****64 withdrew ₹2,400 via Instant UPI (Min ₹500)',
        '+91 93****31 won ₹3,600 on Number 7 (9.0x)'
    ];
    const doubled = [...entries, ...entries];
    const track = document.getElementById('liveTickerTrack');
    track.innerHTML = doubled.map(item =>
        `<span class="inline-flex items-center gap-2 shrink-0"><i class="fa-solid fa-sparkles text-[#00e599] text-[10px]"></i><span>${item}</span></span>`
    ).join('');
}

function startRoundLoop() {
    setInterval(() => {
        roundSeconds--;

        if (roundSeconds <= 5 && roundSeconds > 0) {
            SoundEngine.tick();
            document.getElementById('roundLockOverlay').classList.remove('hidden');
            document.getElementById('lockOverlayCounter').textContent = roundSeconds;
            document.getElementById('lockWarningLabel').textContent = 'Orders locked';
            document.getElementById('marketStatusText').textContent = 'LOCKED';
        } else if (roundSeconds > 5) {
            document.getElementById('roundLockOverlay').classList.add('hidden');
            document.getElementById('lockWarningLabel').textContent = '30s Colour Matrix • Select a target';
            document.getElementById('marketStatusText').textContent = 'LIVE';
        }

        if (roundSeconds <= 0) {
            settleCurrentRound();
            roundSeconds = 30;
            document.getElementById('roundLockOverlay').classList.add('hidden');
        }

        renderTimerDisplay();
    }, 1000);
}

function renderTimerDisplay() {
    const mins = String(Math.floor(roundSeconds / 60)).padStart(2, '0');
    const secs = String(roundSeconds % 60).padStart(2, '0');
    document.getElementById('timerMin1').textContent = mins[0];
    document.getElementById('timerMin2').textContent = mins[1];
    document.getElementById('timerSec1').textContent = secs[0];
    document.getElementById('timerSec2').textContent = secs[1];
    document.getElementById('currentPeriodId').textContent = getCurrentPeriodString();
}

function settleCurrentRound() {
    const settledPeriod = getCurrentPeriodString();
    const winningNumber = Math.floor(Math.random() * 10);
    const meta = getNumberMeta(winningNumber);

    const roundRecord = {
        period: settledPeriod,
        number: winningNumber,
        colours: meta.colours,
        primaryColour: meta.primaryColour,
        size: meta.size,
        settledAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    };

    state.history.unshift(roundRecord);
    if (state.history.length > 40) state.history.pop();

    let totalRoundPayout = 0;
    let totalRoundStake = 0;
    let matchedBetsCount = 0;

    state.bets.forEach(bet => {
        if (bet.period === settledPeriod && bet.status === 'Pending') {
            totalRoundStake += bet.amount;
            let won = false;

            if (bet.category === 'Colour') won = meta.colours.includes(bet.selection);
            else if (bet.category === 'Number') won = Number(bet.selection) === winningNumber;
            else if (bet.category === 'Size') won = bet.selection === meta.size;

            if (won) {
                const payout = Number((bet.amount * bet.payout).toFixed(2));
                bet.status = 'Won';
                bet.payoutAmount = payout;
                totalRoundPayout += payout;
                matchedBetsCount++;
            } else {
                bet.status = 'Lost';
                bet.payoutAmount = 0;
            }
        }
    });

    if (totalRoundPayout > 0) {
        state.balance = Number((state.balance + totalRoundPayout).toFixed(2));
        state.transactions.unshift({
            id: 'WIN' + Math.floor(100000 + Math.random() * 900000),
            type: 'Trade Payout',
            detail: `P${settledPeriod} • #${winningNumber}`,
            amount: totalRoundPayout,
            status: 'Credited',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
        SoundEngine.win();
        fireWinConfetti();
    }

    state.periodCounter++;
    saveAppState();
    renderAll();

    if (totalRoundStake > 0 || matchedBetsCount > 0) {
        openSettlementModal(roundRecord, totalRoundStake, totalRoundPayout);
    }
}

function openSettlementModal(roundRecord, stake, payout) {
    const modal = document.getElementById('settlementModal');
    document.getElementById('settlementPeriodLabel').textContent = `Period ${roundRecord.period}`;
    document.getElementById('settlementHeadline').textContent = `Number ${roundRecord.number} • ${roundRecord.colours.join(' / ')}`;
    document.getElementById('settlementSubtext').textContent = `Size: ${roundRecord.size} • ${roundRecord.settledAt}`;

    const pill = document.getElementById('settlementOutcomePill');
    if (payout > 0) {
        pill.className = 'py-2.5 px-4 rounded-2xl bg-[#00e599]/15 border border-[#00e599]/35 font-mono font-extrabold text-sm text-[#00e599]';
        pill.textContent = `Won ${formatINR(payout)} (Stake ${formatINR(stake)})`;
    } else {
        pill.className = 'py-2.5 px-4 rounded-2xl bg-[#ff3b6b]/15 border border-[#ff3b6b]/35 font-mono font-extrabold text-sm text-rose-300';
        pill.textContent = `No Win on ${formatINR(stake)} Stake`;
    }
    modal.classList.remove('hidden');
}

function closeSettlementModal() {
    SoundEngine.click();
    document.getElementById('settlementModal').classList.add('hidden');
}

// =====================================================================
// 6. ORDER TICKET, UPI DEPOSIT & WITHDRAWAL
// =====================================================================
function renderNumberMatrix() {
    const grid = document.getElementById('numberBallsGrid');
    grid.innerHTML = '';
    for (let n = 0; n <= 9; n++) {
        const meta = getNumberMeta(n);
        const isSelected = activeSlip.category === 'Number' && Number(activeSlip.selection) === n;
        const btn = document.createElement('button');
        btn.onclick = () => selectContract('Number', n, 9);
        btn.className = `h-12 sm:h-13 rounded-2xl font-mono font-black text-base text-white transition transform active:scale-95 flex items-center justify-center ${meta.ballClass} ${isSelected ? 'ring-2 ring-white scale-105' : 'opacity-90 hover:opacity-100'}`;
        btn.textContent = n;
        grid.appendChild(btn);
    }
}

function highlightActiveContractButtons() {
    document.querySelectorAll('.colour-tile').forEach(btn => btn.classList.remove('ring-2', 'ring-white', 'scale-[1.03]'));
    document.querySelectorAll('.size-tile').forEach(btn => {
        btn.className = 'size-tile py-3 px-4 rounded-2xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/15 text-white font-black text-xs sm:text-sm transition active:scale-95';
    });

    if (activeSlip.category === 'Colour') {
        const el = document.getElementById(`btn-colour-${activeSlip.selection}`);
        if (el) el.classList.add('ring-2', 'ring-white', 'scale-[1.03]');
    } else if (activeSlip.category === 'Size') {
        const el = document.getElementById(`btn-size-${activeSlip.selection}`);
        if (el) el.className = 'size-tile py-3 px-4 rounded-2xl bg-[#8b5cf6]/25 border border-[#9d73ff] text-white font-black text-xs sm:text-sm ring-2 ring-white/60 transition active:scale-95';
    }
}

function selectContract(category, selection, payout) {
    SoundEngine.click();
    activeSlip.category = category;
    activeSlip.selection = selection;
    activeSlip.payout = payout;
    renderNumberMatrix();
    highlightActiveContractButtons();
    renderOrderSlip();
}

function setBaseUnit(unit) {
    SoundEngine.click();
    activeSlip.unit = Number(unit);
    document.querySelectorAll('.unit-btn').forEach(btn => {
        const active = Number(btn.dataset.unit) === activeSlip.unit;
        btn.className = active
            ? 'unit-btn py-2 rounded-xl font-mono font-bold text-xs border border-[#00e599] bg-[#00e599]/15 text-[#00e599] transition'
            : 'unit-btn py-2 rounded-xl font-mono font-bold text-xs border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] transition';
    });
    renderOrderSlip();
}

function setQuantity(qty) {
    SoundEngine.click();
    activeSlip.qty = Math.max(1, Math.min(500, Number(qty) || 1));
    document.getElementById('qtyInput').value = activeSlip.qty;
    renderOrderSlip();
}

function adjustQuantity(delta) {
    setQuantity((activeSlip.qty || 1) + delta);
}

function onQuantityInput(val) {
    activeSlip.qty = Math.max(1, Math.min(500, parseInt(val, 10) || 1));
    renderOrderSlip();
}

function renderOrderSlip() {
    const totalCost = activeSlip.unit * activeSlip.qty;
    const potentialWin = totalCost * activeSlip.payout;

    const titleEl = document.getElementById('slipSelectionTitle');
    const badgeEl = document.getElementById('slipCategoryBadge');

    if (activeSlip.category === 'Colour') {
        titleEl.textContent = `${activeSlip.selection} (${activeSlip.payout}.0x)`;
        titleEl.className = activeSlip.selection === 'Green'
            ? 'font-mono font-black text-sm sm:text-base text-[#00e599]'
            : activeSlip.selection === 'Violet'
                ? 'font-mono font-black text-sm sm:text-base text-[#9d73ff]'
                : 'font-mono font-black text-sm sm:text-base text-[#ff3b6b]';
        badgeEl.textContent = 'COLOUR';
    } else if (activeSlip.category === 'Number') {
        titleEl.textContent = `Number ${activeSlip.selection} (9.0x)`;
        titleEl.className = 'font-mono font-black text-sm sm:text-base text-white';
        badgeEl.textContent = 'EXACT NUMBER';
    } else {
        titleEl.textContent = `${activeSlip.selection} (${activeSlip.payout}.0x)`;
        titleEl.className = 'font-mono font-black text-sm sm:text-base text-white';
        badgeEl.textContent = 'SIZE';
    }

    document.getElementById('qtyMultiplierLabel').textContent = `${activeSlip.qty}x`;
    document.getElementById('slipTotalAmount').textContent = formatINR(totalCost);
    document.getElementById('slipPayoutRate').textContent = `${activeSlip.payout}x`;
    document.getElementById('slipPotentialWin').textContent = formatINR(potentialWin);
    document.getElementById('placeBetBtnText').textContent = `PLACE ORDER • ${formatINR(totalCost)}`;

    const mobileQuick = document.getElementById('mobileQuickOrderText');
    if (mobileQuick) mobileQuick.textContent = `Order • ${formatINR(totalCost)}`;

    const lowPrompt = document.getElementById('lowBalancePrompt');
    if (isLoggedIn() && state.balance < totalCost) lowPrompt.classList.remove('hidden');
    else lowPrompt.classList.add('hidden');
}

function placeTradeOrder() {
    requireLoginBeforeAction(() => {
        SoundEngine.click();
        if (roundSeconds <= 5) {
            showToast('Last 5s me orders locked hain.', 'error');
            return;
        }

        const totalCost = activeSlip.unit * activeSlip.qty;
        if (state.balance < totalCost) {
            showToast('Balance kam hai. Pehle fund add karein.', 'error');
            openDepositModal(Math.max(200, totalCost));
            return;
        }

        state.balance = Number((state.balance - totalCost).toFixed(2));
        const periodStr = getCurrentPeriodString();
        const betRecord = {
            id: 'ORD' + Math.floor(100000 + Math.random() * 900000),
            period: periodStr,
            category: activeSlip.category,
            selection: String(activeSlip.selection),
            amount: totalCost,
            payout: activeSlip.payout,
            payoutAmount: 0,
            status: 'Pending',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        };

        state.bets.unshift(betRecord);
        state.transactions.unshift({
            id: betRecord.id,
            type: 'Trade Order',
            detail: `${betRecord.selection} (P${periodStr})`,
            amount: -totalCost,
            status: 'Active',
            time: betRecord.time
        });

        saveAppState();
        renderAll();
        showToast(`Order placed: ${formatINR(totalCost)} on ${betRecord.selection}`, 'success');
    });
}

function requestDepositModal(presetAmount = 200) {
    requireLoginBeforeAction(() => openDepositModal(presetAmount));
}

function requestWithdrawModal() {
    requireLoginBeforeAction(() => openWithdrawModal());
}

function openDepositModal(presetAmount) {
    SoundEngine.click();
    const input = document.getElementById('depositAmountInput');
    if (presetAmount) input.value = Math.max(200, Number(presetAmount));
    else if (Number(input.value) < 200) input.value = 200;
    onDepositAmountChange(input.value);
    startQrSessionTimer();
    document.getElementById('depositModal').classList.remove('hidden');
}

function closeDepositModal() {
    SoundEngine.click();
    document.getElementById('depositModal').classList.add('hidden');
    if (qrTimerInterval) {
        clearInterval(qrTimerInterval);
        qrTimerInterval = null;
    }
}

function startQrSessionTimer() {
    qrExpirySeconds = 300;
    updateQrTimerText();
    if (qrTimerInterval) clearInterval(qrTimerInterval);
    qrTimerInterval = setInterval(() => {
        qrExpirySeconds--;
        if (qrExpirySeconds <= 0) qrExpirySeconds = 300;
        updateQrTimerText();
    }, 1000);
}

function updateQrTimerText() {
    const m = String(Math.floor(qrExpirySeconds / 60)).padStart(2, '0');
    const s = String(qrExpirySeconds % 60).padStart(2, '0');
    const el = document.getElementById('qrSessionTimer');
    if (el) el.textContent = `${m}:${s}`;
}

function setDepositAmount(val) {
    SoundEngine.click();
    document.getElementById('depositAmountInput').value = val;
    onDepositAmountChange(val);
}

function onDepositAmountChange(rawVal) {
    const amt = Number(rawVal) || 0;
    const validMin = amt >= 200;
    const validationEl = document.getElementById('depositValidationMsg');

    if (!validMin) validationEl.classList.remove('hidden');
    else validationEl.classList.add('hidden');

    const isFirstBonusEligible = !state.firstDepositClaimed && validMin;
    const bonusAmt = isFirstBonusEligible ? amt : 0;
    const totalCredit = amt + bonusAmt;

    const bonusBadge = document.getElementById('modalBonusBadge');
    const bonusCalc = document.getElementById('modalBonusCalculation');

    if (!state.firstDepositClaimed) {
        bonusBadge.textContent = '+100% 1st Bonus Ready';
        bonusCalc.textContent = `Pay ${formatINR(amt)} → Bonus +${formatINR(bonusAmt)} → Credit ${formatINR(totalCredit)}`;
    } else {
        bonusBadge.textContent = 'Standard Deposit';
        bonusCalc.textContent = `Pay ${formatINR(amt)} → Credit ${formatINR(amt)}`;
    }

    document.getElementById('qrPayableAmountText').textContent = formatINR(amt);
    document.getElementById('qrTotalCreditText').textContent = formatINR(totalCredit);
    document.getElementById('confirmDepositBtnText').textContent = `Submit UTR • ${formatINR(totalCredit)}`;

    const safeAmt = Math.max(200, amt).toFixed(2);
    const upiUri = `upi://pay?pa=${encodeURIComponent(MERCHANT_UPI_ID)}&pn=${encodeURIComponent(MERCHANT_NAME)}&am=${encodeURIComponent(safeAmt)}&cu=INR&tn=${encodeURIComponent('Deposit_' + safeAmt)}`;
    document.getElementById('upiIntentLink').href = upiUri;

    renderDynamicQrCode(upiUri);
}

function renderDynamicQrCode(upiUri) {
    const mount = document.getElementById('qrCodeMount');
    if (!mount || typeof QRCode === 'undefined') return;
    mount.innerHTML = '';
    new QRCode(mount, {
        text: upiUri,
        width: 156,
        height: 156,
        colorDark: '#06080e',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
    });
}

function copyMerchantUpi() {
    SoundEngine.click();
    const temp = document.createElement('textarea');
    temp.value = MERCHANT_UPI_ID;
    document.body.appendChild(temp);
    temp.select();
    try {
        document.execCommand('copy');
        showToast(`Copied: ${MERCHANT_UPI_ID}`, 'success');
    } catch (e) {
        showToast(`UPI: ${MERCHANT_UPI_ID}`, 'info');
    }
    document.body.removeChild(temp);
}

function autoFillDemoUtr() {
    SoundEngine.click();
    let utr = '';
    for (let i = 0; i < 12; i++) utr += Math.floor(Math.random() * 10);
    document.getElementById('utrNumberInput').value = utr;
    showToast('UTR generated.', 'info');
}

function confirmUpiDeposit() {
    SoundEngine.click();
    const amt = Number(document.getElementById('depositAmountInput').value) || 0;
    const utr = (document.getElementById('utrNumberInput').value || '').replace(/[^0-9]/g, '');

    if (amt < 200) {
        showToast('Minimum deposit ₹200 hai.', 'error');
        return;
    }

    if (!/^\d{12}$/.test(utr)) {
        showToast('12-digit UTR number daalein.', 'error');
        return;
    }

    const isFirstBonus = !state.firstDepositClaimed;
    const bonusAmount = isFirstBonus ? amt : 0;
    const totalCredited = Number((amt + bonusAmount).toFixed(2));
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const approvalRequest = {
        id: 'PAY' + Date.now().toString().slice(-7) + Math.floor(Math.random() * 90 + 10),
        phone: currentPhone || '0000000000',
        upiId: MERCHANT_UPI_ID,
        utr,
        depositAmount: amt,
        bonusAmount,
        totalCredit: totalCredited,
        status: 'Pending',
        submittedAt: nowTime
    };

    pendingApprovals.unshift(approvalRequest);
    savePendingApprovals();

    state.transactions.unshift({
        id: 'PND' + utr.slice(-6),
        type: isFirstBonus ? 'Deposit + Bonus (Pending)' : 'UPI Deposit (Pending)',
        detail: `UTR ${utr}`,
        amount: totalCredited,
        status: 'Pending Approval',
        time: nowTime
    });

    document.getElementById('utrNumberInput').value = '';
    saveAppState();
    closeDepositModal();
    renderAll();
    syncPendingApprovalBadge();
    showToast(`UTR ${utr} submitted for approval.`, 'info');
}

function openWithdrawModal() {
    SoundEngine.click();
    document.getElementById('withdrawAvailableBalance').textContent = formatINR(state.balance);
    validateWithdrawForm();
    document.getElementById('withdrawModal').classList.remove('hidden');
}

function closeWithdrawModal() {
    SoundEngine.click();
    document.getElementById('withdrawModal').classList.add('hidden');
}

function setWithdrawMethod(method) {
    SoundEngine.click();
    withdrawMethod = method;
    const upiBtn = document.getElementById('wMethodUpiBtn');
    const bankBtn = document.getElementById('wMethodBankBtn');
    const upiFields = document.getElementById('withdrawUpiFields');
    const bankFields = document.getElementById('withdrawBankFields');

    if (method === 'UPI') {
        upiBtn.className = 'py-2.5 rounded-xl font-bold text-xs border border-[#8b5cf6] bg-[#8b5cf6]/20 text-white transition';
        bankBtn.className = 'py-2.5 rounded-xl font-bold text-xs border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] transition';
        upiFields.classList.remove('hidden');
        bankFields.classList.add('hidden');
    } else {
        bankBtn.className = 'py-2.5 rounded-xl font-bold text-xs border border-[#8b5cf6] bg-[#8b5cf6]/20 text-white transition';
        upiBtn.className = 'py-2.5 rounded-xl font-bold text-xs border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] transition';
        bankFields.classList.remove('hidden');
        upiFields.classList.add('hidden');
    }
}

function setWithdrawAmount(val) {
    SoundEngine.click();
    document.getElementById('withdrawAmountInput').value = val;
    validateWithdrawForm();
}

function setMaxWithdraw() {
    SoundEngine.click();
    document.getElementById('withdrawAmountInput').value = Math.floor(state.balance);
    validateWithdrawForm();
}

function validateWithdrawForm() {
    const amt = Number(document.getElementById('withdrawAmountInput').value) || 0;
    const msgEl = document.getElementById('withdrawValidationMsg');
    if (amt < 500) {
        msgEl.textContent = 'Minimum withdrawal is ₹500.';
        msgEl.classList.remove('hidden');
        return false;
    }
    if (amt > state.balance) {
        msgEl.textContent = `Insufficient balance (${formatINR(state.balance)}).`;
        msgEl.classList.remove('hidden');
        return false;
    }
    msgEl.classList.add('hidden');
    return true;
}

function submitWithdrawalRequest() {
    SoundEngine.click();
    const amt = Number(document.getElementById('withdrawAmountInput').value) || 0;
    if (amt < 500) {
        showToast('Minimum withdrawal ₹500 hai.', 'error');
        validateWithdrawForm();
        return;
    }
    if (amt > state.balance) {
        showToast('Balance kam hai.', 'error');
        validateWithdrawForm();
        return;
    }

    let destination = '';
    if (withdrawMethod === 'UPI') {
        destination = (document.getElementById('withdrawUpiInput').value || '').trim();
        if (!destination.includes('@')) {
            showToast('Sahi UPI ID daalein.', 'error');
            return;
        }
    } else {
        const holder = (document.getElementById('withdrawHolderInput').value || '').trim();
        const acc = (document.getElementById('withdrawAccInput').value || '').trim();
        const ifsc = (document.getElementById('withdrawIfscInput').value || '').trim().toUpperCase();
        if (!holder || acc.length < 6 || ifsc.length < 8) {
            showToast('Bank details poori daalein.', 'error');
            return;
        }
        destination = `${ifsc} ••••${acc.slice(-4)}`;
    }

    state.balance = Number((state.balance - amt).toFixed(2));
    state.totalWithdrawn = Number((state.totalWithdrawn + amt).toFixed(2));
    state.transactions.unshift({
        id: 'WDR' + Math.floor(100000 + Math.random() * 900000),
        type: `Withdraw (${withdrawMethod})`,
        detail: destination,
        amount: -amt,
        status: 'Processed',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    });

    saveAppState();
    closeWithdrawModal();
    renderAll();
    SoundEngine.win();
    showToast(`Withdrawal of ${formatINR(amt)} submitted!`, 'success');
}

// =====================================================================
// 7. CHARTS, HISTORY TABLES & UI RENDERING
// =====================================================================
function refreshWalletAnimation() {
    SoundEngine.click();
    const icon = document.getElementById('walletSyncIcon');
    icon.classList.add('fa-spin');
    renderWalletAndBonusUi();
    setTimeout(() => icon.classList.remove('fa-spin'), 500);
    showToast('Synced.', 'info');
}

function renderWalletAndBonusUi() {
    document.getElementById('walletBalanceDisplay').textContent = formatINR(state.balance);
    const pill = document.getElementById('firstBonusPill');
    const promoTitle = document.getElementById('promoTitle');
    const promoSub = document.getElementById('promoSubtitle');
    const promoCta = document.getElementById('promoCtaBtn');

    if (!state.firstDepositClaimed) {
        pill.textContent = '+100% 1st Bonus';
        pill.className = 'px-2 py-0.5 rounded-full bg-[#00e599]/15 text-[#00e599] text-[10px] font-bold';
        promoTitle.textContent = '100% FIRST DEPOSIT MATCH';
        promoSub.innerHTML = 'Deposit ₹200+ on UPI <span class="font-mono text-[#00e599]">983939939@axl</span> for an instant <strong class="text-[#00e599]">100% bonus</strong>.';
        promoCta.textContent = 'Claim ₹200 → Get ₹400';
    } else {
        pill.textContent = '1st Bonus Claimed';
        pill.className = 'px-2 py-0.5 rounded-full bg-white/[0.08] text-slate-300 text-[10px] font-bold';
        promoTitle.textContent = 'INSTANT UPI GATEWAY';
        promoSub.innerHTML = 'Deposit ₹200+ anytime on <span class="font-mono text-[#00e599]">983939939@axl</span> or withdraw ₹500+ to UPI/Bank.';
        promoCta.textContent = 'Deposit ₹200+';
    }
}

function renderRecentBalls() {
    const strip = document.getElementById('recentBallsStrip');
    const latestTen = state.history.slice(0, 10);
    strip.innerHTML = latestTen.map(item => {
        const meta = getNumberMeta(item.number);
        return `<span title="Period ${item.period}" class="w-8 h-8 rounded-full font-mono font-extrabold text-xs text-white flex items-center justify-center ${meta.ballClass}">${item.number}</span>`;
    }).join('');
}

function renderParityTrendChart() {
    const svg = document.getElementById('parityTrendSvg');
    const pointsData = [...state.history.slice(0, 15)].reverse();
    if (!pointsData.length) return;

    const width = 600;
    const height = 140;
    const padX = 28;
    const padY = 20;
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;

    const coords = pointsData.map((item, idx) => {
        const x = padX + (pointsData.length === 1 ? usableW / 2 : (idx / (pointsData.length - 1)) * usableW);
        const y = padY + usableH - (Number(item.number) / 9) * usableH;
        return { x, y, item };
    });

    let gridLines = '';
    for (let g = 0; g <= 4; g++) {
        const gy = padY + (g / 4) * usableH;
        gridLines += `<line x1="${padX}" y1="${gy}" x2="${width - padX}" y2="${gy}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="4 4" />`;
    }

    const polylinePoints = coords.map(c => `${c.x},${c.y}`).join(' ');
    const nodes = coords.map(c => {
        const fill = c.item.colours.includes('Violet') ? '#9d73ff' : c.item.colours.includes('Green') ? '#00e599' : '#ff3b6b';
        return `
            <circle cx="${c.x}" cy="${c.y}" r="5.5" fill="${fill}" stroke="#06080e" stroke-width="2" />
            <text x="${c.x}" y="${c.y - 9}" text-anchor="middle" fill="#cbd5e1" font-size="10" font-family="JetBrains Mono, monospace" font-weight="700">${c.item.number}</text>
        `;
    }).join('');

    svg.innerHTML = `${gridLines}<polyline fill="none" stroke="rgba(148,163,184,0.45)" stroke-width="2" points="${polylinePoints}" />${nodes}`;
}

function switchHistoryTab(tabName) {
    SoundEngine.click();
    activeHistoryTab = tabName;
    document.querySelectorAll('.history-tab').forEach(btn => {
        btn.className = 'history-tab px-4 py-2 rounded-xl text-xs font-bold bg-white/[0.05] text-slate-300 hover:bg-white/[0.1] transition';
    });
    const activeBtn = document.getElementById(`tab-${tabName}`);
    if (activeBtn) activeBtn.className = 'history-tab px-4 py-2 rounded-xl text-xs font-extrabold bg-[#00e599] text-slate-950 transition';
    renderHistoryTable();
}

function renderHistoryTable() {
    const container = document.getElementById('historyTableContainer');
    const label = document.getElementById('historyCountLabel');

    if (activeHistoryTab === 'game') {
        const rows = state.history.slice(0, 12);
        label.textContent = `${rows.length} recent rounds`;
        container.innerHTML = `
            <table class="w-full text-left border-collapse text-xs">
                <thead>
                    <tr class="border-b border-white/10 text-slate-400 font-mono text-[11px]">
                        <th class="py-3 px-3">Period</th>
                        <th class="py-3 px-3">Number</th>
                        <th class="py-3 px-3">Colour</th>
                        <th class="py-3 px-3">Size</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-white/5">
                    ${rows.map(r => {
                        const meta = getNumberMeta(r.number);
                        const dots = r.colours.map(c => {
                            const cls = c === 'Green' ? 'bg-[#00e599]' : c === 'Violet' ? 'bg-[#9d73ff]' : 'bg-[#ff3b6b]';
                            return `<span class="inline-flex items-center gap-1.5 mr-2.5 font-semibold text-slate-200"><span class="w-2.5 h-2.5 rounded-full ${cls}"></span>${c}</span>`;
                        }).join('');
                        return `
                            <tr class="hover:bg-white/[0.02]">
                                <td class="py-3 px-3 font-mono font-bold text-slate-300">${r.period}</td>
                                <td class="py-3 px-3"><span class="w-6 h-6 rounded-full font-mono font-black text-xs text-white inline-flex items-center justify-center ${meta.ballClass}">${r.number}</span></td>
                                <td class="py-3 px-3">${dots}</td>
                                <td class="py-3 px-3 font-mono font-bold text-slate-300">${r.size}</td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        `;
    } else if (activeHistoryTab === 'bets') {
        const rows = state.bets.slice(0, 15);
        label.textContent = `${rows.length} orders`;
        if (!rows.length) {
            container.innerHTML = `<div class="text-center py-8 text-xs text-slate-400">Abhi koi trade order nahi hai.</div>`;
            return;
        }
        container.innerHTML = `
            <table class="w-full text-left border-collapse text-xs">
                <thead>
                    <tr class="border-b border-white/10 text-slate-400 font-mono text-[11px]">
                        <th class="py-3 px-3">Period</th>
                        <th class="py-3 px-3">Contract</th>
                        <th class="py-3 px-3">Stake</th>
                        <th class="py-3 px-3">Result</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-white/5">
                    ${rows.map(b => {
                        const badge = b.status === 'Won'
                            ? `<span class="px-2.5 py-0.5 rounded-lg bg-[#00e599]/15 text-[#00e599] font-mono font-bold">+${formatINR(b.payoutAmount)}</span>`
                            : b.status === 'Lost'
                                ? `<span class="px-2.5 py-0.5 rounded-lg bg-[#ff3b6b]/15 text-rose-300 font-mono font-bold">Lost</span>`
                                : `<span class="px-2.5 py-0.5 rounded-lg bg-[#8b5cf6]/20 text-[#9d73ff] font-mono font-bold">Pending</span>`;
                        return `
                            <tr>
                                <td class="py-3 px-3 font-mono text-slate-300">${b.period}</td>
                                <td class="py-3 px-3 font-bold text-white">${b.selection} <span class="text-[10px] text-slate-400">(${b.payout}x)</span></td>
                                <td class="py-3 px-3 font-mono text-slate-200">${formatINR(b.amount)}</td>
                                <td class="py-3 px-3">${badge}</td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        `;
    } else {
        const rows = state.transactions.slice(0, 15);
        label.textContent = `${rows.length} entries`;
        if (!rows.length) {
            container.innerHTML = `<div class="text-center py-8 text-xs text-slate-400">Abhi koi ledger entry nahi hai.</div>`;
            return;
        }
        container.innerHTML = `
            <table class="w-full text-left border-collapse text-xs">
                <thead>
                    <tr class="border-b border-white/10 text-slate-400 font-mono text-[11px]">
                        <th class="py-3 px-3">Type</th>
                        <th class="py-3 px-3">Ref</th>
                        <th class="py-3 px-3">Amount</th>
                        <th class="py-3 px-3">Time</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-white/5">
                    ${rows.map(t => {
                        const positive = Number(t.amount) >= 0;
                        const amtStr = (positive ? '+' : '-') + formatINR(Math.abs(t.amount));
                        return `
                            <tr>
                                <td class="py-3 px-3 font-bold text-white">${t.type}</td>
                                <td class="py-3 px-3 font-mono text-[11px] text-slate-400">${t.detail}</td>
                                <td class="py-3 px-3 font-mono font-extrabold ${positive ? 'text-[#00e599]' : 'text-[#9d73ff]'}">${amtStr}</td>
                                <td class="py-3 px-3 font-mono text-[11px] text-slate-400">${t.time}</td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        `;
    }
}

function renderAll() {
    renderWalletAndBonusUi();
    renderTimerDisplay();
    renderRecentBalls();
    renderNumberMatrix();
    highlightActiveContractButtons();
    renderOrderSlip();
    renderParityTrendChart();
    renderHistoryTable();
    syncPendingApprovalBadge();
}

function showToast(msg, type = 'info') {
    const stack = document.getElementById('toastStack');
    const el = document.createElement('div');
    const theme = {
        success: 'bg-[#0d121d] border-[#00e599]/50 text-[#00e599]',
        error: 'bg-[#0d121d] border-[#ff3b6b]/50 text-rose-300',
        info: 'bg-[#0d121d] border-[#8b5cf6]/50 text-[#9d73ff]'
    };
    const icons = {
        success: 'fa-circle-check text-[#00e599]',
        error: 'fa-circle-exclamation text-[#ff3b6b]',
        info: 'fa-circle-info text-[#9d73ff]'
    };
    el.className = `pointer-events-auto border ${theme[type]} backdrop-blur-xl px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 text-xs font-bold transition-all duration-300 translate-y-2 opacity-0`;
    el.innerHTML = `<i class="fa-solid ${icons[type]} text-base"></i><span>${msg}</span>`;
    stack.appendChild(el);
    requestAnimationFrame(() => el.classList.remove('translate-y-2', 'opacity-0'));
    setTimeout(() => {
        el.classList.add('opacity-0', 'translate-y-2');
        setTimeout(() => el.remove(), 300);
    }, 3400);
}

function fireWinConfetti() {
    if (typeof confetti === 'function') {
        confetti({ particleCount: 90, spread: 75, origin: { y: 0.6 } });
    }
}

window.addEventListener('DOMContentLoaded', () => {
    syncSoundUi();
    renderLiveTicker();
    syncAuthUi();
    renderAll();
    startRoundLoop();
});