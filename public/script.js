
let rewards = [];

async function api(url, options = {}) {
    const response = await fetch(url, {
        credentials: "same-origin",
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        },
        ...options
    });

    if (!response.ok) {
        const message = await response.text();
        throw new Error(message || `Request failed: ${response.status}`);
    }

    if (response.status === 204) return {};
    return response.json();
}

function getValue(id, fallback = "") {
    return document.getElementById(id)?.value ?? fallback;
}

function getChecked(id, fallback = false) {
    return document.getElementById(id)?.checked ?? fallback;
}

function setValue(id, value) {
    const element = document.getElementById(id);
    if (element) element.value = value ?? "";
}

function setChecked(id, value) {
    const element = document.getElementById(id);
    if (element) element.checked = Boolean(value);
}

function setStatus(id, message) {
    const element = document.getElementById(id);
    if (element) element.textContent = message;
}

// DASHBOARD

async function loadDashboard() {
    try {
        const data = await api("/api/status");

        const online = document.querySelector(".online");

        if (online) {
            online.textContent = data.online
                ? "System Online"
                : "System Offline";
        }

        const count = document.getElementById("serverCount");

        if (count) {
            count.textContent = data.servers ?? 0;
        }

        const status = document.getElementById("botStatus");

        if (status) {
            status.textContent = data.online
                ? `Connected: ${data.bot || "Bot"}`
                : "Disconnected";
        }

        const levelData = await api("/api/level-settings");
        setValue("levelState", levelData.enabled ? "On" : "Off");

    } catch (error) {
        setStatus("botStatus", "Backend not connected.");
        console.error("Dashboard:", error);
    }
}

// SELECT MENUS

function fillSelect(id, items, placeholder, selected = "") {
    const select = document.getElementById(id);
    if (!select) return;

    select.replaceChildren();

    const first = document.createElement("option");
    first.value = "";
    first.textContent = placeholder;
    select.appendChild(first);

    for (const item of items || []) {
        const option = document.createElement("option");
        option.value = item.id;
        option.textContent = item.name;
        select.appendChild(option);
    }

    select.value = selected || "";
}

async function loadDiscordOptions() {
    const channelIds = [
        "logChannel",
        "welcomeChannel",
        "goodbyeChannel",
        "announcementChannel",
        "suggestionChannel"
    ];

    const categoryIds = ["ticketCategory"];
    const roleIds = ["rewardRole", "supportRole"];

    try {
        const data = await api("/api/discord-options");

        channelIds.forEach(id => {
            fillSelect(id, data.channels, "Select a channel");
        });

        categoryIds.forEach(id => {
            fillSelect(id, data.categories, "Select a category");
        });

        roleIds.forEach(id => {
            fillSelect(id, data.roles, "Select a role");
        });

        await Promise.all([
            loadWelcome(),
            loadGoodbye(),
            loadLevels(),
            loadOtherSettings()
        ]);

    } catch (error) {
        console.error("Discord options:", error);

        [...channelIds, ...categoryIds, ...roleIds].forEach(id => {
            const select = document.getElementById(id);

            if (select) {
                select.replaceChildren(
                    new Option("Could not load options", "")
                );
            }
        });
    }
}

// LEVEL SYSTEM

async function loadLevels() {
    setStatus("levelStatus", "Loading settings...");

    try {
        const data = await api("/api/level-settings");

        setChecked("enabled", data.enabled ?? true);
        setValue("xpAmount", data.xpAmount ?? 5);
        setValue("minXP", data.minXP ?? 5);
        setValue("maxXP", data.maxXP ?? 10);
        setValue("cooldown", data.cooldown ?? 60);
        setValue("formula", data.formula ?? "sqrt");
        setValue("announcementChannel", data.announcementChannel);
        setValue("levelMessage", data.levelMessage);

        rewards = Array.isArray(data.rewards)
            ? data.rewards
            : [];

        renderRewards();

        setStatus("levelStatus", "Settings loaded successfully.");

    } catch (error) {
        setStatus("levelStatus", "Could not load level settings.");
        console.error(error);
    }
}

async function saveLevels() {
    const data = {
        enabled: getChecked("enabled", true),
        xpAmount: Number(getValue("xpAmount", 5)),
        minXP: Number(getValue("minXP", 5)),
        maxXP: Number(getValue("maxXP", 10)),
        cooldown: Number(getValue("cooldown", 60)),
        formula: getValue("formula", "sqrt"),
        announcementChannel: getValue("announcementChannel"),
        levelMessage: getValue("levelMessage"),
        rewards
    };

    if (
        !Number.isFinite(data.xpAmount) ||
        !Number.isFinite(data.minXP) ||
        !Number.isFinite(data.maxXP) ||
        !Number.isFinite(data.cooldown) ||
        data.xpAmount < 0 ||
        data.minXP < 0 ||
        data.maxXP < data.minXP ||
        data.cooldown < 0
    ) {
        setStatus("levelStatus", "Check the XP values.");
        return;
    }

    setStatus("levelStatus", "Saving...");

    try {
        await api("/api/level-settings", {
            method: "POST",
            body: JSON.stringify(data)
        });

        setStatus("levelStatus", "Settings saved successfully!");
        setValue("levelState", data.enabled ? "On" : "Off");

    } catch (error) {
        setStatus("levelStatus", "Could not save settings.");
        console.error(error);
    }
}

// MEMBER MANAGEMENT

async function updateMember() {
    const memberId = getValue("memberId").trim();
    const xp = Number(getValue("memberXP"));
    const level = Number(getValue("memberLevel"));

    if (
        !/^\d{17,20}$/.test(memberId) ||
        !Number.isInteger(xp) ||
        !Number.isInteger(level) ||
        xp < 0 ||
        level < 0
    ) {
        setStatus(
            "memberStatus",
            "Enter a valid Discord ID, XP and level."
        );
        return;
    }

    try {
        await api("/api/member-level", {
            method: "POST",
            body: JSON.stringify({
                userId: memberId,
                xp,
                level
            })
        });

        setStatus("memberStatus", "Member updated successfully!");

    } catch (error) {
        setStatus("memberStatus", "Could not update member.");
        console.error(error);
    }
}

// ROLE REWARDS

function addReward() {
    const level = Number(getValue("rewardLevel"));
    const roleId = getValue("rewardRole");

    if (!Number.isInteger(level) || level < 1 || !roleId) {
        setStatus("levelStatus", "Select a valid level and role.");
        return;
    }

    rewards.push({ level, roleId });

    renderRewards();

    setValue("rewardLevel", "");
    setValue("rewardRole", "");
}

function removeReward(index) {
    rewards.splice(index, 1);
    renderRewards();
}

function renderRewards() {
    const container = document.getElementById("rewardsList");
    if (!container) return;

    container.replaceChildren();

    rewards.forEach((reward, index) => {
        const item = document.createElement("div");
        item.className = "level-box";

        const label = document.createElement("span");
        label.textContent =
            `Level ${reward.level} — Role ${reward.roleId}`;

        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Remove";
        button.className = "reset-levels";
        button.addEventListener("click", () => removeReward(index));

        item.append(label, button);
        container.appendChild(item);
    });
}

// WELCOME

async function loadWelcome() {
    try {
        const data = await api("/api/welcome-settings");

        setChecked("welcomeEnabled", data.enabled);
        setValue("welcomeChannel", data.channelId);
        setValue("welcomeMessage", data.message);

    } catch (error) {
        console.error("Welcome settings:", error);
    }
}

async function saveWelcome() {
    const data = {
        enabled: getChecked("welcomeEnabled"),
        channelId: getValue("welcomeChannel"),
        message: getValue("welcomeMessage")
    };

    try {
        await api("/api/welcome-settings", {
            method: "POST",
            body: JSON.stringify(data)
        });

        setStatus("welcomeStatus", "Welcome settings saved!");

    } catch (error) {
        setStatus("welcomeStatus", "Could not save welcome settings.");
        console.error(error);
    }
}

// GOODBYE

async function loadGoodbye() {
    try {
        const data = await api("/api/leave-settings");

        setChecked("goodbyeEnabled", data.enabled);
        setValue("goodbyeChannel", data.channelId);
        setValue("goodbyeMessage", data.message);

    } catch (error) {
        console.error("Goodbye settings:", error);
    }
}

async function saveGoodbye() {
    const data = {
        enabled: getChecked("goodbyeEnabled"),
        channelId: getValue("goodbyeChannel"),
        message: getValue("goodbyeMessage")
    };

    try {
        await api("/api/leave-settings", {
            method: "POST",
            body: JSON.stringify(data)
        });

        setStatus("goodbyeStatus", "Goodbye settings saved!");

    } catch (error) {
        setStatus("goodbyeStatus", "Could not save goodbye settings.");
        console.error(error);
    }
}

// OTHER SETTINGS

async function loadOtherSettings() {
    try {
        const data = await api("/api/settings");

        setChecked("moderationEnabled", data.moderation?.enabled);
        setValue("logChannel", data.moderation?.logChannel);

        setChecked("ticketsEnabled", data.tickets?.enabled);
        setValue("ticketCategory", data.tickets?.categoryId);
        setValue("supportRole", data.tickets?.supportRoleId);

        setChecked("suggestionsEnabled", data.suggestions?.enabled);
        setValue("suggestionChannel", data.suggestions?.channelId);

        setValue("botPrefix", data.bot?.prefix ?? "!");

    } catch (error) {
        console.error("Settings:", error);
    }
}

async function saveOtherSettings() {
    const data = {
        moderation: {
            enabled: getChecked("moderationEnabled"),
            logChannel: getValue("logChannel")
        },
        tickets: {
            enabled: getChecked("ticketsEnabled"),
            categoryId: getValue("ticketCategory"),
            supportRoleId: getValue("supportRole")
        },
        suggestions: {
            enabled: getChecked("suggestionsEnabled"),
            channelId: getValue("suggestionChannel")
        },
        bot: {
            prefix: getValue("botPrefix", "!").trim()
        }
    };

    try {
        await api("/api/settings", {
            method: "POST",
            body: JSON.stringify(data)
        });

        setStatus("moderationStatus", "Settings saved!");
        setStatus("ticketsStatus", "Settings saved!");
        setStatus("suggestionsStatus", "Settings saved!");
        setStatus("generalStatus", "Settings saved!");

    } catch (error) {
        setStatus("generalStatus", "Could not save settings.");
        console.error(error);
    }
}

// NAVIGATION

function setupNavigation() {
    document.querySelectorAll(".sidebar nav a").forEach(link => {
        link.addEventListener("click", () => {
            document.querySelectorAll(".sidebar nav a")
                .forEach(item => item.classList.remove("active"));

            link.classList.add("active");
        });
    });
}

// START

document.addEventListener("DOMContentLoaded", () => {
    setupNavigation();
    loadDashboard();
    loadDiscordOptions();
});
