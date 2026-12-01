
require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  Partials,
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

app.use(express.json({ limit: "1mb" }));

// Health check
app.get("/health", (req, res) => res.status(200).send("OK"));

// Dashboard authentication
function safeEqual(a, b) {
  const crypto = require("crypto");
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

app.use((req, res, next) => {
  const expectedUser = process.env.DASHBOARD_USER;
  const expectedPassword = process.env.DASHBOARD_PASSWORD;

  if (!expectedUser || !expectedPassword) {
    return res.status(503).send("Dashboard authentication is not configured.");
  }

  const header = req.headers.authorization || "";
  const [scheme, encoded] = header.split(" ");

  if (scheme === "Basic" && encoded) {
    let decoded = "";
    try {
      decoded = Buffer.from(encoded, "base64").toString("utf8");
    } catch {
      decoded = "";
    }

    const separator = decoded.indexOf(":");
    const user = separator >= 0 ? decoded.slice(0, separator) : "";
    const password = separator >= 0 ? decoded.slice(separator + 1) : "";

    if (safeEqual(user, expectedUser) && safeEqual(password, expectedPassword)) {
      return next();
    }
  }

  res.set("WWW-Authenticate", 'Basic realm="Private Discord Dashboard", charset="UTF-8"');
  return res.status(401).send("Authentication required.");
});

app.use(express.static(path.join(__dirname, "public")));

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
let data = readJSON(DATA_FILE, {
  members: {},
  tickets: {}
});

data.members ??= {};
data.tickets ??= {};

function saveConfig() {
  writeJSON(CONFIG_FILE, config);
}

function saveData() {
  writeJSON(DATA_FILE, data);
}

function getGuildConfig(guildId) {
  config[guildId] ??= {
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

  return config[guildId];
}

function getMemberData(guildId, userId) {
  const key = `${guildId}_${userId}`;

  data.members[key] ??= {
    xp: 0,
    level: 0,
    lastXP: 0,
    warnings: 0
  };

  return data.members[key];
}

function calculateLevel(xp) {
  return Math.floor(Math.sqrt(xp / 100));
}

function formatMessage(message, member, level) {
  return String(message || "")
    .replaceAll("{user}", `<@${member.id}>`)
    .replaceAll("{username}", member.user.username)
    .replaceAll("{level}", String(level ?? ""));
}

function isSnowflake(value) {
  return typeof value === "string" && /^\d{17,20}$/.test(value);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});

client.once("ready", () => {
  console.log(`MY BOT is online as ${client.user.tag}`);
  client.user.setActivity("MY BOT Dashboard");
});

client.on("guildMemberAdd", async member => {
  try {
    const settings = getGuildConfig(member.guild.id).welcome;
    if (!settings.enabled || !isSnowflake(settings.channelId)) return;

    const channel = member.guild.channels.cache.get(settings.channelId);
    if (!channel || !channel.isTextBased()) return;

    await channel.send({
      content: formatMessage(settings.message, member)
    });
  } catch (error) {
    console.error("Welcome error:", error);
  }
});

client.on("guildMemberRemove", async member => {
  try {
    const settings = getGuildConfig(member.guild.id).goodbye;
    if (!settings.enabled || !isSnowflake(settings.channelId)) return;

    const channel = member.guild.channels.cache.get(settings.channelId);
    if (!channel || !channel.isTextBased()) return;

    await channel.send({
      content: formatMessage(settings.message, member)
    });
  } catch (error) {
    console.error("Goodbye error:", error);
  }
});

// LEVEL SYSTEM AND COMMANDS

client.on("messageCreate", async message => {
  try {
    if (!message.guild || message.author.bot) return;

    const settings = getGuildConfig(message.guild.id);
    const levelSettings = settings.levels;

    if (levelSettings.enabled) {
      const memberData = getMemberData(message.guild.id, message.author.id);

      const now = Date.now();
      const cooldown = Math.max(0, Number(levelSettings.cooldown) || 0) * 1000;

      if (now - memberData.lastXP >= cooldown) {
        const min = Math.max(0, Number(levelSettings.minXP) || 0);
        const max = Math.max(min, Number(levelSettings.maxXP) || min);

        const gained = Math.floor(Math.random() * (max - min + 1) + min);

        const oldLevel = calculateLevel(memberData.xp);

        memberData.xp += gained;
        memberData.lastXP = now;

        const newLevel = calculateLevel(memberData.xp);
        memberData.level = newLevel;

        if (newLevel > oldLevel) {
          const channel = message.guild.channels.cache.get(
            levelSettings.announcementChannel
          );

          if (channel && channel.isTextBased()) {
            await channel.send(
              formatMessage(levelSettings.levelMessage, message.member, newLevel)
            );
          }

          for (const reward of levelSettings.rewards || []) {
            if (
              newLevel >= Number(reward.level) &&
              isSnowflake(reward.roleId)
            ) {
              const role = message.guild.roles.cache.get(reward.roleId);

              if (role) {
                await message.member.roles.add(role).catch(console.error);
              }
            }
          }
        }

        saveData();
      }
    }

    const prefix = settings.bot.prefix || "!";

    if (!message.content.startsWith(prefix)) return;

    const args = message.content
      .slice(prefix.length)
      .trim()
      .split(/\s+/);

    const command = (args.shift() || "").toLowerCase();

    if (command === "ping") {
      return message.reply(`Pong! ${client.ws.ping}ms`);
    }

    if (command === "help") {
      return message.reply(
        "**MY BOT Commands**\n" +
        "`!ping` - سرعة البوت\n" +
        "`!help` - قائمة الأوامر\n" +
        "`!rank` - مستواك\n" +
        "`!ticket` - فتح تذكرة\n" +
        "`!suggest` - إرسال اقتراح\n" +
        "`!kick @member` - طرد عضو\n" +
        "`!ban @member` - حظر عضو\n" +
        "`!clear number` - مسح رسائل"
      );
    }

    if (command === "rank") {
      const memberData = getMemberData(message.guild.id, message.author.id);

      return message.reply(
        `⭐ مستواك: ${calculateLevel(memberData.xp)}\n` +
        `✨ XP: ${memberData.xp}`
      );
    }

    if (command === "kick") {
      if (!message.member.permissions.has(PermissionsBitField.Flags.KickMembers)) {
        return message.reply("ليس لديك صلاحية طرد الأعضاء.");
      }

      const target = message.mentions.members.first();

      if (!target) return message.reply("منشن العضو أولاً.");
      if (!target.kickable) return message.reply("لا أستطيع طرد هذا العضو.");

      await target.kick("Kicked by moderator");
      return message.reply(`تم طرد ${target.user.tag}`);
    }

    if (command === "ban") {
      if (!message.member.permissions.has(PermissionsBitField.Flags.BanMembers)) {
        return message.reply("ليس لديك صلاحية الحظر.");
      }

      const target = message.mentions.members.first();

      if (!target) return message.reply("منشن العضو أولاً.");
      if (!target.bannable) return message.reply("لا أستطيع حظر هذا العضو.");

      await target.ban({ reason: "Banned by moderator" });
      return message.reply(`تم حظر ${target.user.tag}`);
    }

    if (command === "clear") {
      if (!message.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
        return message.reply("ليس لديك صلاحية مسح الرسائل.");
      }

      const amount = Number(args[0]);

      if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
        return message.reply("اكتب رقماً من 1 إلى 100.");
      }

      const deleted = await message.channel.bulkDelete(amount, true);

      const notice = await message.channel.send(
        `تم مسح ${deleted.size} رسالة.`
      );

      setTimeout(() => {
        notice.delete().catch(() => {});
      }, 4000);
    }

    if (command === "ticket") {
      await sendTicketPanel(message.channel);
    }

    if (command === "suggest") {
      const suggestion = args.join(" ");

      const channel = message.guild.channels.cache.get(
        settings.suggestions.channelId
      );

      if (!settings.suggestions.enabled || !channel || !channel.isTextBased()) {
        return message.reply("نظام الاقتراحات غير مضبوط.");
      }

      if (!suggestion) {
        return message.reply("اكتب اقتراحك بعد الأمر.");
      }

      const embed = new EmbedBuilder()
        .setTitle("💡 اقتراح جديد")
        .setDescription(suggestion)
        .setFooter({ text: `بواسطة ${message.author.tag}` })
        .setColor("#7957ff")
        .setTimestamp();

      const sent = await channel.send({ embeds: [embed] });

      await sent.react("👍");
      await sent.react("👎");

      return message.reply("تم إرسال اقتراحك!");
    }
  } catch (error) {
    console.error("Message command error:", error);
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
        description: "مشكلة تقنية أو استفسار",
        value: "support",
        emoji: "🛠️"
      },
      {
        label: "شكوى",
        description: "تقديم شكوى للإدارة",
        value: "complaint",
        emoji: "📩"
      },
      {
        label: "طلب آخر",
        description: "أي طلب أو استفسار آخر",
        value: "other",
        emoji: "📌"
      }
    );

  const row = new ActionRowBuilder().addComponents(menu);

  const embed = new EmbedBuilder()
    .setTitle("🎫 مركز التذاكر")
    .setDescription("اختر نوع التذكرة من القائمة لفتح تذكرة خاصة.")
    .setColor("#7957ff");

  await channel.send({
    embeds: [embed],
    components: [row]
  });
}

// BUTTONS AND MENUS

client.on("interactionCreate", async interaction => {
  try {
    if (!interaction.guild) return;

    if (
      interaction.isStringSelectMenu() &&
      interaction.customId === "ticket_create"
    ) {
      const settings = getGuildConfig(interaction.guild.id).tickets;

      if (!settings.enabled) {
        return interaction.reply({
          content: "نظام التذاكر متوقف حالياً.",
          ephemeral: true
        });
      }

      const existing = interaction.guild.channels.cache.find(
        channel => channel.topic === `ticket-owner:${interaction.user.id}`
      );

      if (existing) {
        return interaction.reply({
          content: `لديك تذكرة مفتوحة بالفعل: ${existing}`,
          ephemeral: true
        });
      }

      const channelOptions = {
        name: `ticket-${interaction.user.username}`
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "")
          .slice(0, 90),
        type: ChannelType.GuildText,
        topic: `ticket-owner:${interaction.user.id}`,
        permissionOverwrites: [
          {
            id: interaction.guild.id,
            deny: [PermissionsBitField.Flags.ViewChannel]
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

      if (isSnowflake(settings.categoryId)) {
        channelOptions.parent = settings.categoryId;
      }

      if (isSnowflake(settings.supportRoleId)) {
        channelOptions.permissionOverwrites.push({
          id: settings.supportRoleId,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
            PermissionsBitField.Flags.ReadMessageHistory
          ]
        });
      }

      const ticketChannel = await interaction.guild.channels.create(channelOptions);

      const closeButton = new ButtonBuilder()
        .setCustomId("ticket_close")
        .setLabel("إغلاق التذكرة")
        .setEmoji("🔒")
        .setStyle(ButtonStyle.Danger);

      const row = new ActionRowBuilder().addComponents(closeButton);

      await ticketChannel.send({
        content: `أهلاً ${interaction.user}، اشرح مشكلتك هنا.`,
        components: [row]
      });

      return interaction.reply({
        content: `تم فتح تذكرتك: ${ticketChannel}`,
        ephemeral: true
      });
    }

    if (
      interaction.isButton() &&
      interaction.customId === "ticket_close"
    ) {
      const ownerId = interaction.channel.topic?.replace("ticket-owner:", "");
      const isOwner = ownerId === interaction.user.id;

      const isStaff = interaction.memberPermissions?.has(
        PermissionsBitField.Flags.ManageChannels
      );

      if (!isOwner && !isStaff) {
        return interaction.reply({
          content: "ليس لديك صلاحية إغلاق هذه التذكرة.",
          ephemeral: true
        });
      }

      await interaction.reply("سيتم إغلاق التذكرة خلال ثوانٍ.");

      setTimeout(() => {
        interaction.channel.delete().catch(console.error);
      }, 3000);
    }
  } catch (error) {
    console.error("Interaction error:", error);

    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "حدث خطأ أثناء تنفيذ الطلب.",
        ephemeral: true
      }).catch(() => {});
    }
  }
});

// DASHBOARD API

app.get("/api/status", (req, res) => {
  res.json({
    online: client.isReady(),
    servers: client.guilds.cache.size,
    bot: client.user?.tag || null
  });
});

app.get("/api/level-settings", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;

  if (!isSnowflake(guildId)) {
    return res.status(400).json({ error: "Guild ID required" });
  }

  res.json(getGuildConfig(guildId).levels);
});

app.post("/api/level-settings", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;

  if (!isSnowflake(guildId)) {
    return res.status(400).json({ error: "Guild ID required" });
  }

  const body = req.body;
  const settings = getGuildConfig(guildId).levels;

  settings.enabled = Boolean(body.enabled);
  settings.xpAmount = Math.max(0, Number(body.xpAmount) || 0);
  settings.minXP = Math.max(0, Number(body.minXP) || 0);
  settings.maxXP = Math.max(settings.minXP, Number(body.maxXP) || 0);
  settings.cooldown = Math.max(0, Number(body.cooldown) || 0);
  settings.formula = body.formula || "sqrt";
  settings.announcementChannel = isSnowflake(body.announcementChannel)
    ? body.announcementChannel
    : "";
  settings.levelMessage = String(body.levelMessage || "");
  settings.rewards = Array.isArray(body.rewards) ? body.rewards : [];

  saveConfig();
  res.json({ success: true });
});

app.get("/api/welcome-settings", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;

  if (!isSnowflake(guildId)) {
    return res.status(400).json({ error: "Guild ID required" });
  }

  res.json(getGuildConfig(guildId).welcome);
});

app.post("/api/welcome-settings", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;

  if (!isSnowflake(guildId)) {
    return res.status(400).json({ error: "Guild ID required" });
  }

  const body = req.body;
  const settings = getGuildConfig(guildId).welcome;

  settings.enabled = Boolean(body.enabled);
  settings.channelId = isSnowflake(body.channelId) ? body.channelId : "";
  settings.message = String(body.message || "");

  saveConfig();
  res.json({ success: true });
});

app.get("/api/leave-settings", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;

  if (!isSnowflake(guildId)) {
    return res.status(400).json({ error: "Guild ID required" });
  }

  res.json(getGuildConfig(guildId).goodbye);
});

app.post("/api/leave-settings", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;

  if (!isSnowflake(guildId)) {
    return res.status(400).json({ error: "Guild ID required" });
  }

  const body = req.body;
  const settings = getGuildConfig(guildId).goodbye;

  settings.enabled = Boolean(body.enabled);
  settings.channelId = isSnowflake(body.channelId) ? body.channelId : "";
  settings.message = String(body.message || "");

  saveConfig();
  res.json({ success: true });
});

app.get("/api/settings", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;

  if (!isSnowflake(guildId)) {
    return res.status(400).json({ error: "Guild ID required" });
  }

  res.json(getGuildConfig(guildId));
});

app.post("/api/settings", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;

  if (!isSnowflake(guildId)) {
    return res.status(400).json({ error: "Guild ID required" });
  }

  const settings = getGuildConfig(guildId);
  const body = req.body;

  if (body.moderation) {
    settings.moderation.enabled = Boolean(body.moderation.enabled);
    settings.moderation.logChannel =
      isSnowflake(body.moderation.logChannel)
        ? body.moderation.logChannel
        : "";
  }

  if (body.tickets) {
    settings.tickets.enabled = Boolean(body.tickets.enabled);
    settings.tickets.categoryId =
      isSnowflake(body.tickets.categoryId)
        ? body.tickets.categoryId
        : "";
    settings.tickets.supportRoleId =
      isSnowflake(body.tickets.supportRoleId)
        ? body.tickets.supportRoleId
        : "";
  }

  if (body.suggestions) {
    settings.suggestions.enabled = Boolean(body.suggestions.enabled);
    settings.suggestions.channelId =
      isSnowflake(body.suggestions.channelId)
        ? body.suggestions.channelId
        : "";
  }

  if (body.bot) {
    settings.bot.prefix = String(body.bot.prefix || "!").slice(0, 5);
  }

  saveConfig();
  res.json({ success: true });
});

app.post("/api/member-level", (req, res) => {
  const guildId = req.query.guildId || process.env.DEFAULT_GUILD_ID;
  const { memberId, xp, level } = req.body;

  if (!isSnowflake(guildId) || !isSnowflake(memberId)) {
    return res.status(400).json({ error: "Invalid IDs" });
  }

  if (
    !Number.isInteger(xp) ||
    xp < 0 ||
    !Number.isInteger(level) ||
    level < 0
  ) {
    return res.status(400).json({ error: "Invalid XP or level" });
  }

  const member = getMemberData(guildId, memberId);
  member.xp = xp;
  member.level = level;

  saveData();
  res.json({ success: true });
});

// START SERVER AND BOT

if (!process.env.DISCORD_TOKEN) {
  console.error("Missing DISCORD_TOKEN in environment variables.");
  process.exit(1);
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Dashboard API running on port ${PORT}`);
});

client.login(process.env.DISCORD_TOKEN).catch(error => {
  console.error("Discord login failed:", error);
});
