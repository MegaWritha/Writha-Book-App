import { Timestamp } from "firebase/firestore";

export type GroupType = "reading" | "research" | "discussion" | "study";
export type TabType = "Chats" | "Friends" | "Groups";
export type NotificationType = 
  | "like" | "comment" | "follow" | "purchase" | "review" 
  | "mention" | "weave" | "book_approved" | "book_rejected"
  | "follow_request" | "follow_request_accepted" | "message" | "event_rsvp" | "event_published"
    | "share" | "repost" | "content_moderated" | "publication_update"
    | "admin_warning" | "admin_message";

export interface UserProfile {
  id: string;
  displayName: string;
  username: string;
  photoURL?: string;
  bio?: string;
  isOnline: boolean;
  weaveCount: number;
  createdAt?: Timestamp;
  displayNameLower?: string;
  usernameLower?: string;
}

export interface ChatMessage {
  id: string;
  participants: string[];
  lastMessage: string;
  lastMessageAt: Timestamp;
  unreadCount: Record<string, number>;
  createdAt: Timestamp;
  firstMessageSenderId?: string;
  lastMessageSenderId?: string;
  messageRequestStatusByUser?: Record<string, "pending" | "accepted" | "ignored">;
}

export interface GroupWeave {
  id: string;
  name: string;
  type: GroupType;
  privacy: "public" | "private";
  createdBy: string;
  members: string[];
  createdAt: Timestamp;
  lastActivity: Timestamp;
  topic?: string;
  inviteCode?: string;
  bookTitle?: string;
}

export interface Notification {
  id: string;
  type: NotificationType;
  message: string;
  body?: string;
  fromUserId?: string;
  fromId?: string;
  fromUsername?: string;
  fromImage?: string;
  preview?: string;
  chatId?: string;
  eventId?: string;
  requestStatus?: "pending" | "accepted" | "declined" | "cancelled";
  read: boolean;
  createdAt: Timestamp;
  relatedId?: string;
}
