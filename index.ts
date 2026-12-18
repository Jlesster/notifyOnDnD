/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { showNotification } from "@api/Notifications";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import {
  ChannelStore,
  GuildStore,
  NavigationRouter,
  RelationshipStore,
  UserStore,
} from "@webpack/common";
import { findStoreLazy } from "@webpack";

// Lazily find the PresenceStore so we can check current status
const PresenceStore = findStoreLazy("PresenceStore");

const settings = definePluginSettings({
  dmOnly: {
    type: OptionType.BOOLEAN,
    description: "Only notify for DMs (not server mentions)",
    default: true,
    restartNeeded: false,
  },
  friendsOnly: {
    type: OptionType.BOOLEAN,
    description: "Only notify for messages from friends",
    default: false,
    restartNeeded: false,
  },
  mentionsOnly: {
    type: OptionType.BOOLEAN,
    description: "Only notify when you are mentioned (in servers)",
    default: true,
    restartNeeded: false,
  },
  serverMessages: {
    type: OptionType.SELECT,
    description: "What to show for server (non-DM) notifications",
    options: [
      { label: "Sender's avatar", value: "avatar" },
      { label: "Server icon", value: "server" },
      { label: "Avatar as icon, server icon as image", value: "both", default: true },
    ],
  },
});

function isDND(): boolean {
  const currentUser = UserStore.getCurrentUser();
  if (!currentUser) return false;
  const status = PresenceStore.getStatus(currentUser.id);
  return status === "dnd";
}

function isDM(channelId: string): boolean {
  const channel = ChannelStore.getChannel(channelId);
  // type 1 = DM, type 3 = group DM
  return channel?.type === 1 || channel?.type === 3;
}

function isMentioned(message: any): boolean {
  const currentUser = UserStore.getCurrentUser();
  if (!currentUser) return false;
  if (message.mentions?.some((u: any) => u.id === currentUser.id)) return true;
  if (message.mention_everyone) return true;
  return false;
}

function isFriend(userId: string): boolean {
  // relationship type 1 = friend
  return RelationshipStore.getRelationshipType(userId) === 1;
}

function getChannelName(channelId: string): string {
  const channel = ChannelStore.getChannel(channelId);
  if (!channel) return "Unknown";
  if (channel.type === 1) {
    const recipient = UserStore.getUser(channel.recipients?.[0]);
    return recipient ? `@${recipient.username}` : "DM";
  }
  if (channel.type === 3) return channel.name || "Group DM";
  const guild = GuildStore.getGuild(channel.guild_id);
  return guild ? `#${channel.name} (${guild.name})` : `#${channel.name}`;
}

const CDN = "https://cdn.discordapp.com";

function getAvatarUrl(author: any, guildId?: string, memberAvatar?: string): string {
  // per-server avatar, if they set one
  if (guildId && memberAvatar)
    return `${CDN}/guilds/${guildId}/users/${author.id}/avatars/${memberAvatar}.png?size=128`;
  if (author.avatar)
    return `${CDN}/avatars/${author.id}/${author.avatar}.png?size=128`;
  // no custom avatar: default one (new usernames use the id, legacy ones the discriminator)
  const index =
    author.discriminator && author.discriminator !== "0"
      ? Number(author.discriminator) % 5
      : Number((BigInt(author.id) >> 22n) % 6n);
  return `${CDN}/embed/avatars/${index}.png`;
}

function getServerIconUrl(guildId?: string): string | undefined {
  if (!guildId) return;
  const guild = GuildStore.getGuild(guildId);
  return guild?.icon ? `${CDN}/icons/${guild.id}/${guild.icon}.png?size=128` : undefined;
}

export default definePlugin({
  name: "NotifyOnDND",
  description:
    "Shows desktop notifications for messages even while Discord status is set to DND",
  authors: [
    {
      name: "jless",
      id: 0n,
    },
  ],
  settings,

  flux: {
    MESSAGE_CREATE({
      message,
      channelId,
    }: {
      message: any;
      channelId: string;
    }) {
      // Only fire when we're actually in DND
      if (!isDND()) return;

      const currentUser = UserStore.getCurrentUser();
      if (!currentUser) return;

      // Ignore our own messages
      if (message.author?.id === currentUser.id) return;

      // Ignore bots
      if (message.author?.bot) return;

      const dm = isDM(channelId);

      // Apply filters
      if (settings.store.dmOnly && !dm) return;
      if (settings.store.friendsOnly && !isFriend(message.author?.id)) return;
      if (!dm && settings.store.mentionsOnly && !isMentioned(message)) return;

      const sender =
        message.author?.global_name || message.author?.username || "Someone";
      const channelName = getChannelName(channelId);
      const body = message.content
        ? message.content.slice(0, 100) +
          (message.content.length > 100 ? "…" : "")
        : message.attachments?.length
          ? "[Attachment]"
          : "[Message]";

      const guildId: string | undefined = ChannelStore.getChannel(channelId)?.guild_id;
      const avatarUrl = getAvatarUrl(message.author, guildId, message.member?.avatar);
      const serverIcon = dm ? undefined : getServerIconUrl(guildId);
      const mode = settings.store.serverMessages;

      const icon = mode === "server" && serverIcon ? serverIcon : avatarUrl;
      const image = mode === "both" ? serverIcon : undefined;

      showNotification({
        title: `${sender} — ${channelName}`,
        body,
        icon,
        image,
        // noPersist: false lets the notification stay until dismissed
        noPersist: false,
        onClick() {
          NavigationRouter?.transitionToGuild?.(guildId ?? "@me", channelId, message.id);
        },
      });
    },
  },
});
