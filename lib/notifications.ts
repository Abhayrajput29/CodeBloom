import { isMongoConfigured } from "@/lib/mongodb/client";
import { broadcastRealtimeEvent } from "@/lib/realtime/events";

export interface NotificationItem {
  id: string;
  type: "vote" | "comment" | "follow" | "update" | "welcome";
  actorName: string;
  actorUsername: string;
  message: string;
  projectSlug?: string;
  projectName?: string;
  read: boolean;
  createdAt: string;
}

const memoryNotifications = new Map<string, NotificationItem[]>();

export async function getUserNotifications(userId: string): Promise<{ notifications: NotificationItem[]; unreadCount: number }> {
  if (isMongoConfigured()) {
    try {
      const { getNotificationsCollection } = await import("@/lib/mongodb/collections");
      const collection = await getNotificationsCollection();
      const docs = await collection
        .find({ userId })
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray();

      const notifications: NotificationItem[] = docs.map((doc) => ({
        id: doc.id,
        type: doc.type,
        actorName: doc.actorName,
        actorUsername: doc.actorUsername,
        message: doc.message,
        projectSlug: doc.projectSlug,
        projectName: doc.projectName,
        read: doc.read,
        createdAt: doc.createdAt,
      }));
      const unreadCount = notifications.filter((n) => !n.read).length;
      return { notifications, unreadCount };
    } catch {
      return { notifications: [], unreadCount: 0 };
    }
  }

  const items = memoryNotifications.get(userId) || [];
  const unreadCount = items.filter((n) => !n.read).length;
  return { notifications: [...items], unreadCount };
}

export async function markNotificationsAsRead(
  userId: string,
  options: { notificationId?: string; all?: boolean }
): Promise<{ success: boolean; unreadCount: number }> {
  if (isMongoConfigured()) {
    try {
      const { getNotificationsCollection } = await import("@/lib/mongodb/collections");
      const collection = await getNotificationsCollection();
      if (options.all) {
        await collection.updateMany({ userId, read: false }, { $set: { read: true } });
      } else if (options.notificationId) {
        await collection.updateOne({ userId, id: options.notificationId }, { $set: { read: true } });
      }
      const remainingUnread = await collection.countDocuments({ userId, read: false });
      return { success: true, unreadCount: remainingUnread };
    } catch {
      return { success: false, unreadCount: 0 };
    }
  }

  const list = memoryNotifications.get(userId) || [];
  if (options.all) {
    for (const item of list) {
      item.read = true;
    }
  } else if (options.notificationId) {
    const target = list.find((n) => n.id === options.notificationId);
    if (target) target.read = true;
  }

  const unreadCount = list.filter((n) => !n.read).length;
  return { success: true, unreadCount };
}

export async function addNotification(
  userId: string,
  notification: Omit<NotificationItem, "id" | "createdAt" | "read">,
  actorId = "system"
): Promise<NotificationItem> {
  const item: NotificationItem = {
    ...notification,
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    read: false,
    createdAt: new Date().toISOString(),
  };

  if (isMongoConfigured()) {
    try {
      const cols = await import("@/lib/mongodb/collections");
      if (typeof cols.getNotificationsCollection === "function") {
        const collection = await cols.getNotificationsCollection();
        await collection.insertOne({
          _id: item.id,
          id: item.id,
          userId,
          actorId,
          actorName: item.actorName,
          actorUsername: item.actorUsername,
          type: item.type,
          projectId: item.projectSlug,
          projectSlug: item.projectSlug,
          projectName: item.projectName,
          message: item.message,
          read: false,
          createdAt: item.createdAt,
        });
      }
      broadcastRealtimeEvent(`user:${userId}`, "notification", { notification: item });
      return item;
    } catch {
      return item;
    }
  }

  const list = memoryNotifications.get(userId) || [];
  list.unshift(item);
  memoryNotifications.set(userId, list);
  broadcastRealtimeEvent(`user:${userId}`, "notification", { notification: item });
  return item;
}
