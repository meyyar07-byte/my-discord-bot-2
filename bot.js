
"use strict";

require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  PermissionsBitField,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder
} = require("discord.js");

const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "100kb" }));

// FILES
const CONFIG_FILE = path.join(__dirname, "backend.json");
const DATA_FILE = path.join(__dirname, "bot-data.json");

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJSON(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

let config = readJSON(CONFIG_FILE, {});
let data = readJSON(DATA_FILE, { members: {} });

data.members ??= {};

function saveConfig() {
  writeJSON(CONFIG_FILE, config);
}

function saveData() {
  writeJSON(DATA_FILE, data);
}

// HEALTH CHECK
app.get("/health", (req, res) => {
  res.send("OK");
});

// DASHBOARD SECURITY
app.use((req, res, next) => {
  const username = process.env.DASHBOARD_USER;
  const password = process.env.DASHBOARD_PASSWORD;

  if (!username || !password) {
    return res.status(503).send(
      "Dashboard login is not configured."
    );
  }

  const auth = req.headers.authorization;

  if (auth && auth.startsWith("Basic ")) {
    try {
      const decoded = Buffer.from(
        auth.split(" ")[1],
        "base64"
      ).toString();

      const separator = decoded.indexOf(":");

      const user = decoded.slice(0, separator);
      const pass = decoded.slice(separator + 1);

      if (user === username && pass === password) {
        return next();
      }
    } catch {
      // Invalid authorization header
    }
  }

  res.setHeader(
    "WWW-Authenticate",
    'Basic realm="Private Dashboard"'
  );

  return res.status(401).send("Login required");
});

// DASHBOARD FILES
app.use(express.static(path.join(__dirname, "public")));

// DISCORD CLIENT
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

// DEFAULT SETTINGS
function defaultGuildConfig() {
  return {
    levels: {
      enabled: true,
      xpAmount: 5,
      minXP: 5,
      maxXP: 10,
      cooldown: 60,
      formula: "sqrt",
      announcementChannel: "",
      levelMessage: "مبروك {user}! وصلت للمستوى {level}!",
      rewards: []
    },

    welcome: {
      enabled: false,
      channelId: "",
      message: "أهلاً {user} نورت السيرفر!"
    },

    goodbye: {
      enabled: false,
      channelId: "",
      message: "مع السلامة {user}!"
    },

    moderation: {
      enabled: true,
      logChannel: ""
    },

    tickets: {
      enabled: true,
      categoryId: "",
      supportRoleId: ""
    },

    suggestions: {
      enabled: true,
      channelId: ""
    },

    bot: {
      prefix: "!"
    }
  };
}

function getGuildConfig(guildId) {
  const defaults = defaultGuildConfig();

  if (!config[guildId]) {
    config[guildId] = defaults;
    saveConfig();
  } else {
    for (const key of Object.keys(defaults)) {
      config[guildId][key] = {
        ...defaults[key],
        ...(config[guildId][key] || {})
      };
    }
  }

  return config[guildId];
}

// MEMBER DATA
function getMemberData(guildId, userId) {
  const key = `${guildId}_${userId}`;

  if (!data.members[key]) {
    data.members[key] = {
      xp: 0,
      level: 0,
      lastXP: 0
    };
  }

  return data.members[key];
}

// LEVEL CALCULATION
function calculateLevel(xp, formula = "sqrt") {
  xp = Math.max(0, Number(xp) || 0);

  if (formula === "linear") {
    return Math.floor(xp / 100);
  }

  return Math.floor(Math.sqrt(xp / 100));
}

// GUILD
function getGuild(req, res) {
  const guildId =
    req.query.guildId ||
    process.env.DEFAULT_GUILD_ID;

  if (!guildId) {
    res.status(400).json({
      error: "DEFAULT_GUILD_ID is missing"
    });
    return null;
  }

  const guild = client.guilds.cache.get(guildId);

  if (!guild) {
    res.status(404).json({
      error: "Bot is not in this server"
    });
    return null;
  }

  return guild;
}

// MESSAGE FORMAT
function formatMessage(message, member, level) {
  return String(message || "")
    .replaceAll("{user}", `<@${member.id}>`)
    .replaceAll("{username}", member.user.username)
    .replaceAll("{level}", String(level ?? ""));
}

// DISCORD OPTIONS
app.get("/api/discord-options", async (req, res) => {
  try {
    const guild = getGuild(req, res);
    if (!guild) return;

    await guild.channels.fetch();
    await guild.roles.fetch();

    res.json({
      channels: guild.channels.cache
        .filter(channel =>
          channel.type === ChannelType.GuildText ||
          channel.type === ChannelType.GuildAnnouncement
        )
        .map(channel => ({
          id: channel.id,
          name: channel.name
        })),

      categories: guild.channels.cache
        .filter(channel =>
          channel.type === ChannelType.GuildCategory
        )
        .map(channel => ({
          id: channel.id,
          name: channel.name
        })),

      roles: guild.roles.cache
        .filter(role => role.id !== guild.id)
        .map(role => ({
          id: role.id,
          name: role.name
        }))
    });
  } catch (error) {
    console.error("Discord options:", error);

    res.status(500).json({
      error: "Could not load Discord options"
    });
  }
});

// STATUS
app.get("/api/status", (req, res) => {
  res.json({
    online: client.isReady(),
    servers: client.guilds.cache.size,
    bot: client.user?.tag || "Offline"
  });
});

// GUILDS
app.get("/api/guilds", (req, res) => {
  res.json(
    client.guilds.cache.map(guild => ({
      id: guild.id,
      name: guild.name
    }))
  );
});

// CHANNELS
app.get("/api/channels", async (req, res) => {
  try {
    const guild = getGuild(req, res);
    if (!guild) return;

    await guild.channels.fetch();

    res.json(
      guild.channels.cache
        .filter(channel =>
          channel.type === ChannelType.GuildText ||
          channel.type === ChannelType.GuildAnnouncement
        )
        .map(channel => ({
          id: channel.id,
          name: channel.name,
          type: channel.type
        }))
    );
  } catch (error) {
    console.error("Channels:", error);
    res.status(500).json({ error: "Failed to load channels" });
  }
});

// ROLES
app.get("/api/roles", async (req, res) => {
  try {
    const guild = getGuild(req, res);
    if (!guild) return;

    await guild.roles.fetch();

    res.json(
      guild.roles.cache
        .filter(role => role.id !== guild.id)
        .map(role => ({
          id: role.id,
          name: role.name
        }))
    );
  } catch (error) {
    console.error("Roles:", error);
    res.status(500).json({ error: "Failed to load roles" });
  }
});

// WELCOME EVENT
client.on("guildMemberAdd", async member => {
  try {
    const settings = getGuildConfig(
      member.guild.id
    ).welcome;

    if (!settings.enabled || !settings.channelId) return;

    const channel = await member.guild.channels.fetch(
      settings.channelId
    );

    if (channel?.isTextBased()) {
      await channel.send(
        formatMessage(settings.message, member)
      );
    }
  } catch (error) {
    console.error("Welcome:", error);
  }
});

// GOODBYE EVENT
client.on("guildMemberRemove", async member => {
  try {
    const settings = getGuildConfig(
      member.guild.id
    ).goodbye;

    if (!settings.enabled || !settings.channelId) return;

    const channel = await member.guild.channels.fetch(
      settings.channelId
    );

    if (channel?.isTextBased()) {
      await channel.send(
        formatMessage(settings.message, member)
      );
    }
  } catch (error) {
    console.error("Goodbye:", error);
  }
});

// XP AND COMMANDS
client.on("messageCreate", async message => {
  try {
    if (!message.guild || message.author.bot) return;

    const settings = getGuildConfig(message.guild.id);

    // XP SYSTEM
    if (settings.levels.enabled) {
      const memberData = getMemberData(
        message.guild.id,
        message.author.id
      );

      const now = Date.now();

      const cooldown = Math.max(
        0,
        Number(settings.levels.cooldown) || 0
      ) * 1000;

      if (now - memberData.lastXP >= cooldown) {
        const min = Math.max(
          0,
          Number(settings.levels.minXP) || 0
        );

        const max = Math.max(
          min,
          Number(settings.levels.maxXP) || min
        );

        const gained = Math.floor(
          Math.random() * (max - min + 1) + min
        );

        const formula = settings.levels.formula || "sqrt";

        const oldLevel = calculateLevel(
          memberData.xp,
          formula
        );

        memberData.xp += gained;
        memberData.lastXP = now;

        const newLevel = calculateLevel(
          memberData.xp,
          formula
        );

        memberData.level = newLevel;

        if (newLevel > oldLevel) {
          const channel = message.guild.channels.cache.get(
            settings.levels.announcementChannel
          );

          if (channel?.isTextBased()) {
            await channel.send(
              formatMessage(
                settings.levels.levelMessage,
                message.member,
                newLevel
              )
            );
          }

          // LEVEL REWARDS
          for (const reward of settings.levels.rewards || []) {
            if (
              newLevel >= Number(reward.level) &&
              reward.roleId
            ) {
              const role = message.guild.roles.cache.get(
                reward.roleId
              );

              if (
                role &&
                message.member &&
                !message.member.roles.cache.has(role.id)
              ) {
                await message.member.roles.add(role)
                  .catch(console.error);
              }
            }
          }
        }

        saveData();
      }
    }

    // COMMANDS
    const prefix = settings.bot.prefix || "!";

    if (!message.content.startsWith(prefix)) return;

    const args = message.content
      .slice(prefix.length)
      .trim()
      .split(/\s+/);

    const command = (args.shift() || "").toLowerCase();

    // PING
    if (command === "ping") {
      return message.reply(
        `Pong! ${client.ws.ping}ms`
      );
    }

    // HELP
    if (command === "help") {
      return message.reply(
        "**أوامر البوت**\n" +
        "`!ping` سرعة البوت\n" +
        "`!help` المساعدة\n" +
        "`!rank` مستواك\n" +
        "`!ticket` فتح تذكرة\n" +
        "`!suggest` اقتراح\n" +
        "`!kick @member` طرد\n" +
        "`!ban @member` حظر\n" +
        "`!clear 10` مسح رسائل"
      );
    }

    // RANK
    if (command === "rank") {
      const member = getMemberData(
        message.guild.id,
        message.author.id
      );

      const level = calculateLevel(
        member.xp,
        settings.levels.formula
      );

      return message.reply(
        `⭐ المستوى: ${level}\n✨ XP: ${member.xp}`
      );
    }

    // MODERATION
    if (
      ["kick", "ban", "clear"].includes(command) &&
      !settings.moderation.enabled
    ) {
      return message.reply(
        "نظام الإشراف متوقف حالياً."
      );
    }

    // KICK
    if (command === "kick") {
      if (!message.member.permissions.has(
        PermissionsBitField.Flags.KickMembers
      )) {
        return message.reply("ما عندك صلاحية الطرد.");
      }

      const target = message.mentions.members.first();

      if (!target) {
        return message.reply("منشن العضو أولاً.");
      }

      if (!target.kickable) {
        return message.reply("ما أقدر أطرد هذا العضو.");
      }

      await target.kick();

      return message.reply(
        `تم طرد ${target.user.tag}`
      );
    }

    // BAN
    if (command === "ban") {
      if (!message.member.permissions.has(
        PermissionsBitField.Flags.BanMembers
      )) {
        return message.reply("ما عندك صلاحية الحظر.");
      }

      const target = message.mentions.members.first();

      if (!target) {
        return message.reply("منشن العضو أولاً.");
      }

      if (!target.bannable) {
        return message.reply("ما أقدر أحظر هذا العضو.");
      }

      await target.ban();

      return message.reply(
        `تم حظر ${target.user.tag}`
      );
    }

    // CLEAR
    if (command === "clear") {
      if (!message.member.permissions.has(
        PermissionsBitField.Flags.ManageMessages
      )) {
        return message.reply(
          "ما عندك صلاحية مسح الرسائل."
        );
      }

      const amount = Number(args[0]);

      if (
        !Number.isInteger(amount) ||
        amount < 1 ||
        amount > 100
      ) {
        return message.reply(
          "اكتب رقماً من 1 إلى 100."
        );
      }

      const deleted = await message.channel.bulkDelete(
        amount,
        true
      );

      const notice = await message.channel.send(
        `تم مسح ${deleted.size} رسالة.`
      );

      setTimeout(() => {
        notice.delete().catch(() => {});
      }, 4000);
    }

    // TICKET
    if (command === "ticket") {
      await sendTicketPanel(message.channel);
    }

    // SUGGESTIONS
    if (command === "suggest") {
      const suggestion = args.join(" ");

      const channel = message.guild.channels.cache.get(
        settings.suggestions.channelId
      );

      if (!suggestion) {
        return message.reply(
          "اكتب اقتراحك بعد الأمر."
        );
      }

      if (
        !settings.suggestions.enabled ||
        !channel?.isTextBased()
      ) {
        return message.reply(
          "نظام الاقتراحات غير مضبوط."
        );
      }

      const embed = new EmbedBuilder()
        .setTitle("💡 اقتراح جديد")
        .setDescription(suggestion)
        .setColor("#7957ff")
        .setFooter({
          text: `بواسطة ${message.author.tag}`
        })
        .setTimestamp();

      const sent = await channel.send({
        embeds: [embed]
      });

      await sent.react("👍");
      await sent.react("👎");

      return message.reply(
        "تم إرسال اقتراحك!"
      );
    }

  } catch (error) {
    console.error("Message error:", error);
  }
});

// TICKET PANEL
async function sendTicketPanel(channel) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId("ticket_create")
    .setPlaceholder("اختر نوع التذكرة")
    .addOptions(
      {
        label: "الدعم الفني",
        value: "support",
        emoji: "🛠️"
      },
      {
        label: "شكوى",
        value: "complaint",
        emoji: "📩"
      },
      {
        label: "طلب آخر",
        value: "other",
        emoji: "📌"
      }
    );

  const row = new ActionRowBuilder().addComponents(menu);

  const embed = new EmbedBuilder()
    .setTitle("🎫 مركز التذاكر")
    .setDescription("اختر نوع التذكرة من القائمة.")
    .setColor("#7957ff");

  await channel.send({
    embeds: [embed],
    components: [row]
  });
}

// INTERACTIONS
client.on("interactionCreate", async interaction => {
  try {
    if (!interaction.guild) return;

    // CREATE TICKET
    if (
      interaction.isStringSelectMenu() &&
      interaction.customId === "ticket_create"
    ) {
      const settings = getGuildConfig(
        interaction.guild.id
      ).tickets;

      if (!settings.enabled) {
        return interaction.reply({
          content: "نظام التذاكر متوقف.",
          ephemeral: true
        });
      }

      const existing = interaction.guild.channels.cache.find(
        channel =>
          channel.topic === `ticket-owner:${interaction.user.id}`
      );

      if (existing) {
        return interaction.reply({
          content: `لديك تذكرة مفتوحة: ${existing}`,
          ephemeral: true
        });
      }

      const ticketType = interaction.values[0];

      const options = {
        name: `ticket-${interaction.user.username}`
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "")
          .slice(0, 90),
        type: ChannelType.GuildText,
        topic: `ticket-owner:${interaction.user.id}`,
        permissionOverwrites: [
          {
            id: interaction.guild.id,
            deny: [
              PermissionsBitField.Flags.ViewChannel
            ]
          },
          {
            id: interaction.user.id,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
              PermissionsBitField.Flags.ReadMessageHistory
            ]
          }
        ]
      };

      if (settings.categoryId) {
        options.parent = settings.categoryId;
      }

      if (settings.supportRoleId) {
        options.permissionOverwrites.push({
          id: settings.supportRoleId,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
            PermissionsBitField.Flags.ReadMessageHistory
          ]
        });
      }

      const ticket = await interaction.guild.channels.create(
        options
      );

      const closeButton = new ButtonBuilder()
        .setCustomId("ticket_close")
        .setLabel("إغلاق التذكرة")
        .setStyle(ButtonStyle.Danger);

      const row = new ActionRowBuilder()
        .addComponents(closeButton);

      await ticket.send({
        content:
          `أهلاً ${interaction.user}، ` +
          `نوع التذكرة: **${ticketType}**\n` +
          "اشرح مشكلتك هنا.",
        components: [row]
      });

      return interaction.reply({
        content: `تم فتح تذكرتك: ${ticket}`,
        ephemeral: true
      });
    }

    // CLOSE TICKET
    if (
      interaction.isButton() &&
      interaction.customId === "ticket_close"
    ) {
      const ownerId = interaction.channel.topic
        ?.replace("ticket-owner:", "");

      const isOwner = ownerId === interaction.user.id;

      const isStaff = interaction.memberPermissions?.has(
        PermissionsBitField.Flags.ManageChannels
      );

      if (!isOwner && !isStaff) {
        return interaction.reply({
          content: "ما عندك صلاحية إغلاق التذكرة.",
          ephemeral: true
        });
      }

      await interaction.reply(
        "سيتم إغلاق التذكرة بعد 3 ثوانٍ."
      );

      setTimeout(() => {
        interaction.channel.delete().catch(console.error);
      }, 3000);
    }

  } catch (error) {
    console.error("Interaction error:", error);

    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "حدث خطأ أثناء تنفيذ العملية.",
        ephemeral: true
      }).catch(() => {});
    }
  }
});

// WELCOME SETTINGS
app.get("/api/welcome-settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  res.json(getGuildConfig(guild.id).welcome);
});

app.post("/api/welcome-settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  const settings = getGuildConfig(guild.id).welcome;

  settings.enabled = Boolean(req.body.enabled);
  settings.channelId = req.body.channelId || "";
  settings.message = String(req.body.message || "");

  saveConfig();

  res.json({ success: true });
});

// GOODBYE SETTINGS
app.get("/api/leave-settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  res.json(getGuildConfig(guild.id).goodbye);
});

app.post("/api/leave-settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  const settings = getGuildConfig(guild.id).goodbye;

  settings.enabled = Boolean(req.body.enabled);
  settings.channelId = req.body.channelId || "";
  settings.message = String(req.body.message || "");

  saveConfig();

  res.json({ success: true });
});

// LEVEL SETTINGS
app.get("/api/level-settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  res.json(getGuildConfig(guild.id).levels);
});

app.post("/api/level-settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  const body = req.body;
  const settings = getGuildConfig(guild.id).levels;

  const minXP = Number(body.minXP);
  const maxXP = Number(body.maxXP);
  const xpAmount = Number(body.xpAmount);
  const cooldown = Number(body.cooldown);

  if (
    ![minXP, maxXP, xpAmount, cooldown].every(Number.isFinite) ||
    minXP < 0 ||
    maxXP < minXP ||
    xpAmount < 0 ||
    cooldown < 0
  ) {
    return res.status(400).json({
      error: "Invalid level settings"
    });
  }

  settings.enabled = Boolean(body.enabled);
  settings.xpAmount = xpAmount;
  settings.minXP = minXP;
  settings.maxXP = maxXP;
  settings.cooldown = cooldown;

  settings.formula = [
    "sqrt",
    "linear",
    "custom"
  ].includes(body.formula)
    ? body.formula
    : "sqrt";

  settings.announcementChannel =
    body.announcementChannel || "";

  settings.levelMessage = String(
    body.levelMessage ||
    "مبروك {user}! وصلت للمستوى {level}!"
  );

  settings.rewards = Array.isArray(body.rewards)
    ? body.rewards.filter(reward =>
        Number.isInteger(Number(reward.level)) &&
        Number(reward.level) >= 1 &&
        /^\d{17,20}$/.test(reward.roleId || "")
      )
    : [];

  saveConfig();

  res.json({ success: true });
});

// GENERAL SETTINGS
app.get("/api/settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  res.json(getGuildConfig(guild.id));
});

app.post("/api/settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  const settings = getGuildConfig(guild.id);
  const body = req.body;

  for (const key of [
    "moderation",
    "tickets",
    "suggestions",
    "bot"
  ]) {
    if (body[key] && typeof body[key] === "object") {
      settings[key] = {
        ...settings[key],
        ...body[key]
      };
    }
  }

  saveConfig();

  res.json({ success: true });
});

// UPDATE MEMBER XP AND LEVEL
app.post("/api/member-level", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  const { userId, xp, level } = req.body;

  if (
    !/^\d{17,20}$/.test(userId || "") ||
    !Number.isInteger(xp) ||
    !Number.isInteger(level) ||
    xp < 0 ||
    level < 0
  ) {
    return res.status(400).json({
      error: "Invalid member data"
    });
  }

  const member = getMemberData(guild.id, userId);

  member.xp = Math.max(
    xp,
    level * level * 100
  );

  member.level = calculateLevel(
    member.xp,
    getGuildConfig(guild.id).levels.formula
  );

  saveData();

  res.json({
    success: true,
    xp: member.xp,
    level: member.level
  });
});

// START SERVER
app.listen(PORT, () => {
  console.log(
    `Dashboard API running on port ${PORT}`
  );
});

// START DISCORD BOT
client.once("ready", () => {
  console.log(
    `Bot is online: ${client.user.tag}`
  );
});

if (!process.env.DISCORD_TOKEN) {
  console.error("DISCORD_TOKEN is missing!");
} else {
  client.login(process.env.DISCORD_TOKEN)
    .catch(error => {
      console.error("Discord login failed:", error);
    });
}
