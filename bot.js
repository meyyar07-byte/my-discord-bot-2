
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

app.use(express.json());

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

// حماية الداشبورد
app.use((req, res, next) => {
  const username = process.env.DASHBOARD_USER;
  const password = process.env.DASHBOARD_PASSWORD;

  if (!username || !password) {
    return res.status(503).send("Dashboard login is not configured.");
  }

  const auth = req.headers.authorization;

  if (auth && auth.startsWith("Basic ")) {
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
  }

  res.setHeader(
    "WWW-Authenticate",
    'Basic realm="Private Dashboard"'
  );

  return res.status(401).send("Login required");
});

// ملفات الداشبورد
app.use(express.static(path.join(__dirname, "public")));

// البوت
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});

// الإعدادات الافتراضية
function getGuildConfig(guildId) {
  if (!config[guildId]) {
    config[guildId] = {
      levels: {
        enabled: true,
        minXP: 5,
        maxXP: 10,
        cooldown: 60,
        announcementChannel: "",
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

    saveConfig();
  }

  return config[guildId];
}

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

function calculateLevel(xp) {
  return Math.floor(Math.sqrt(xp / 100));
}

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

function formatMessage(message, member) {
  return String(message || "")
    .replaceAll("{user}", `<@${member.id}>`)
    .replaceAll("{username}", member.user.username);
}

// حالة البوت
app.get("/health", (req, res) => {
  res.send("OK");
});

app.get("/api/status", (req, res) => {
  res.json({
    online: client.isReady(),
    servers: client.guilds.cache.size,
    bot: client.user?.tag || "Offline"
  });
});

// قائمة السيرفرات
app.get("/api/guilds", (req, res) => {
  res.json(
    client.guilds.cache.map(guild => ({
      id: guild.id,
      name: guild.name
    }))
  );
});

// قائمة الرومات
app.get("/api/channels", async (req, res) => {
  try {
    const guild = getGuild(req, res);
    if (!guild) return;

    await guild.channels.fetch();

    const channels = guild.channels.cache
      .filter(channel =>
        channel.type === ChannelType.GuildText ||
        channel.type === ChannelType.GuildAnnouncement
      )
      .map(channel => ({
        id: channel.id,
        name: channel.name,
        type: channel.type
      }));

    res.json(channels);
  } catch (error) {
    console.error("Channels error:", error);
    res.status(500).json({ error: "Failed to load channels" });
  }
});

// قائمة الرتب
app.get("/api/roles", async (req, res) => {
  try {
    const guild = getGuild(req, res);
    if (!guild) return;

    await guild.roles.fetch();

    const roles = guild.roles.cache
      .filter(role => role.id !== guild.id)
      .map(role => ({
        id: role.id,
        name: role.name
      }));

    res.json(roles);
  } catch (error) {
    console.error("Roles error:", error);
    res.status(500).json({ error: "Failed to load roles" });
  }
});

// الترحيب
client.on("guildMemberAdd", async member => {
  try {
    const settings = getGuildConfig(member.guild.id).welcome;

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
    console.error("Welcome error:", error);
  }
});

// المغادرة
client.on("guildMemberRemove", async member => {
  try {
    const settings = getGuildConfig(member.guild.id).goodbye;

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
    console.error("Goodbye error:", error);
  }
});

// نظام المستويات والأوامر
client.on("messageCreate", async message => {
  try {
    if (!message.guild || message.author.bot) return;

    const settings = getGuildConfig(message.guild.id);

    // XP
    if (settings.levels.enabled) {
      const memberData = getMemberData(
        message.guild.id,
        message.author.id
      );

      const now = Date.now();
      const cooldown = Math.max(
        0,
        Number(settings.levels.cooldown) || 60
      ) * 1000;

      if (now - memberData.lastXP >= cooldown) {
        const min = Math.max(
          0,
          Number(settings.levels.minXP) || 5
        );

        const max = Math.max(
          min,
          Number(settings.levels.maxXP) || 10
        );

        const gained = Math.floor(
          Math.random() * (max - min + 1) + min
        );

        const oldLevel = calculateLevel(memberData.xp);

        memberData.xp += gained;
        memberData.lastXP = now;

        const newLevel = calculateLevel(memberData.xp);
        memberData.level = newLevel;

        if (newLevel > oldLevel) {
          const channel = message.guild.channels.cache.get(
            settings.levels.announcementChannel
          );

          if (channel?.isTextBased()) {
            await channel.send(
              `🎉 مبروك <@${message.author.id}>! وصلت للمستوى ${newLevel}`
            );
          }

          for (const reward of settings.levels.rewards || []) {
            if (
              newLevel >= Number(reward.level) &&
              reward.roleId
            ) {
              const role = message.guild.roles.cache.get(
                reward.roleId
              );

              if (role) {
                await message.member.roles.add(role)
                  .catch(console.error);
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

    if (command === "rank") {
      const member = getMemberData(
        message.guild.id,
        message.author.id
      );

      return message.reply(
        `⭐ المستوى: ${calculateLevel(member.xp)}\n✨ XP: ${member.xp}`
      );
    }

    if (command === "kick") {
      if (!message.member.permissions.has(
        PermissionsBitField.Flags.KickMembers
      )) {
        return message.reply("ما عندك صلاحية الطرد.");
      }

      const target = message.mentions.members.first();

      if (!target) return message.reply("منشن العضو أولاً.");
      if (!target.kickable) {
        return message.reply("ما أقدر أطرد هذا العضو.");
      }

      await target.kick();
      return message.reply(`تم طرد ${target.user.tag}`);
    }

    if (command === "ban") {
      if (!message.member.permissions.has(
        PermissionsBitField.Flags.BanMembers
      )) {
        return message.reply("ما عندك صلاحية الحظر.");
      }

      const target = message.mentions.members.first();

      if (!target) return message.reply("منشن العضو أولاً.");
      if (!target.bannable) {
        return message.reply("ما أقدر أحظر هذا العضو.");
      }

      await target.ban();
      return message.reply(`تم حظر ${target.user.tag}`);
    }

    if (command === "clear") {
      if (!message.member.permissions.has(
        PermissionsBitField.Flags.ManageMessages
      )) {
        return message.reply("ما عندك صلاحية مسح الرسائل.");
      }

      const amount = Number(args[0]);

      if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
        return message.reply("اكتب رقماً من 1 إلى 100.");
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

    if (command === "ticket") {
      await sendTicketPanel(message.channel);
    }

    if (command === "suggest") {
      const suggestion = args.join(" ");
      const channel = message.guild.channels.cache.get(
        settings.suggestions.channelId
      );

      if (!suggestion) {
        return message.reply("اكتب اقتراحك بعد الأمر.");
      }

      if (!settings.suggestions.enabled || !channel?.isTextBased()) {
        return message.reply("نظام الاقتراحات غير مضبوط.");
      }

      const embed = new EmbedBuilder()
        .setTitle("💡 اقتراح جديد")
        .setDescription(suggestion)
        .setColor("#7957ff")
        .setFooter({
          text: `بواسطة ${message.author.tag}`
        })
        .setTimestamp();

      const sent = await channel.send({ embeds: [embed] });
      await sent.react("👍");
      await sent.react("👎");

      return message.reply("تم إرسال اقتراحك!");
    }
  } catch (error) {
    console.error("Message error:", error);
  }
});

// لوحة التذاكر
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

// تفاعلات التذاكر
client.on("interactionCreate", async interaction => {
  try {
    if (!interaction.guild) return;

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

      const ticket = await interaction.guild.channels.create(options);

      const closeButton = new ButtonBuilder()
        .setCustomId("ticket_close")
        .setLabel("إغلاق التذكرة")
        .setStyle(ButtonStyle.Danger);

      const row = new ActionRowBuilder().addComponents(closeButton);

      await ticket.send({
        content: `أهلاً ${interaction.user}، اشرح مشكلتك هنا.`,
        components: [row]
      });

      return interaction.reply({
        content: `تم فتح تذكرتك: ${ticket}`,
        ephemeral: true
      });
    }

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

      await interaction.reply("سيتم إغلاق التذكرة بعد 3 ثوانٍ.");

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

// إعدادات الترحيب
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

// إعدادات المغادرة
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

// إعدادات المستويات
app.get("/api/level-settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  res.json(getGuildConfig(guild.id).levels);
});

app.post("/api/level-settings", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  const settings = getGuildConfig(guild.id).levels;
  const body = req.body;

  settings.enabled = Boolean(body.enabled);
  settings.minXP = Math.max(0, Number(body.minXP) || 0);
  settings.maxXP = Math.max(
    settings.minXP,
    Number(body.maxXP) || settings.minXP
  );
  settings.cooldown = Math.max(0, Number(body.cooldown) || 0);
  settings.announcementChannel = body.announcementChannel || "";
  settings.rewards = Array.isArray(body.rewards)
    ? body.rewards
    : [];

  saveConfig();
  res.json({ success: true });
});

// إعدادات عامة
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

  if (body.moderation) {
    settings.moderation = {
      ...settings.moderation,
      ...body.moderation
    };
  }

  if (body.tickets) {
    settings.tickets = {
      ...settings.tickets,
      ...body.tickets
    };
  }

  if (body.suggestions) {
    settings.suggestions = {
      ...settings.suggestions,
      ...body.suggestions
    };
  }

  if (body.bot) {
    settings.bot = {
      ...settings.bot,
      ...body.bot
    };
  }

  saveConfig();
  res.json({ success: true });
});

// جلب مستوى عضو
app.post("/api/member-level", (req, res) => {
  const guild = getGuild(req, res);
  if (!guild) return;

  const userId = req.body.userId;

  if (!userId) {
    return res.status(400).json({
      error: "userId is required"
    });
  }

  const member = getMemberData(guild.id, userId);

  res.json({
    xp: member.xp,
    level: calculateLevel(member.xp)
  });
});

// تشغيل الموقع
app.listen(PORT, () => {
  console.log(`Dashboard API running on port ${PORT}`);
});

// تشغيل البوت
if (!process.env.DISCORD_TOKEN) {
  console.error("DISCORD_TOKEN is missing!");
} else {
  client.login(process.env.DISCORD_TOKEN).catch(error => {
    console.error("Discord login failed:", error);
  });
}
