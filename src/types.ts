export type AdminLevel = 'super' | 'editor';

export type PartnerStatus = 'pending' | 'active' | 'suspended';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  photoURL?: string;
  role: 'client' | 'partner' | 'admin';
  emailVerified?: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface AdminRecord {
  uid: string;
  level: AdminLevel;
  displayName?: string;
  email?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

export interface PartnerProfile {
  id: string; // Matches owner UID
  userId: string;
  companyName: string;
  nif: string;
  technicalResponsible: string;
  email: string;
  phone: string;
  address: string;
  province?: string;
  municipality?: string;
  validationDocuments: string; // Alvará / Licença Comercial / Registo Predial
  status: PartnerStatus;
  verified?: boolean;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PartnerPrivateInfo {
  partnerId: string;
  nif: string;
  email: string;
  phone: string;
  address: string;
  validationDocuments: string;
  technicalResponsible: string;
  notes?: string;
  updatedAt: string;
}

export type DealType = 'venda' | 'arrendamento' | 'trespasse';

export type PropertyCondition = 'novo' | 'usado' | 'em_construcao' | 'remodelado';

export type PropertyStatus = 'disponivel' | 'reservado' | 'vendido' | 'arrendado';

export type CurrencyCode = 'AOA' | 'USD' | 'EUR';

export interface MediaItem {
  id: string;
  url: string;
  thumbUrl: string;
  key: string;
  thumbKey?: string;
  mimeType: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  order: number;
}

export interface Property {
  id: string;
  title: string;
  code: string;
  dealType: DealType;
  category: string; // category slug
  categorySlug?: string;
  categoryName: string;
  price: number;
  currency: CurrencyCode;
  isNegotiable: boolean;
  province: string;
  municipality: string;
  neighborhood: string;
  location?: string; // normalized search text
  addressReference?: string;
  area: number; // m²
  bedrooms: number;
  bathrooms: number;
  parkingSpaces: number;
  parking?: number; // canonical alias for parkingSpaces
  features: string[];
  description: string;
  condition: PropertyCondition;
  status: PropertyStatus;
  isFeatured: boolean;
  featured?: boolean; // canonical alias for isFeatured
  images: string[];
  media?: MediaItem[];
  videoUrl?: string | null;
  hasVideo?: boolean;
  viewsCount?: number;
  createdAt: string;
  updatedAt: string;
  ownerUid?: string;
  publishedBy?: string;
  publishedByName?: string;
  partnerCompanyName?: string;
  partnerId?: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  type: 'residential' | 'commercial' | 'land' | 'service';
  icon?: string;
  order: number;
  isActive: boolean;
}

export interface LocationConfig {
  id: string;
  province: string;
  municipalities: string[];
  order: number;
}

export interface SiteSettings {
  id: string;
  heroTitle: string;
  heroSubtitle: string;
  heroBannerImage?: string;
  marqueeNotice: string;
  showMarquee: boolean;
  aboutStory: string;
  aboutMission: string;
  aboutVision: string;
  aboutValues: string[];
  servicesList: { title: string; description: string; icon: string }[];
  phone: string;
  phone2?: string;
  phone3?: string;
  whatsapp: string;
  email: string;
  email2?: string;
  website?: string;
  instagram?: string;
  facebook?: string;
  address: string;
  workingHours: string;
  logoUrl?: string;
  profilePhotoUrl?: string;
  updatedAt: string;
}

export type ConversationStatus = 'open' | 'handoff' | 'closed';

export interface Conversation {
  id: string;
  visitorId: string; // Owner UID (auth or anonymous)
  clientName: string;
  displayName?: string;
  clientPhone?: string;
  clientEmail?: string;
  status?: ConversationStatus;
  lastMessage: string;
  lastMessageAt: string;
  unreadByAdmin: number;
  unreadByUser: number;
  unreadByClient?: number;
  propertyInterestId?: string;
  propertyId?: string;
  propertyCode?: string;
  propertyTitle?: string;
  assignedAdminUid?: string;
  createdAt: string;
  updatedAt?: string;
}

export type MessageSenderRole = 'client' | 'admin' | 'bot';

export interface Message {
  id: string;
  conversationId: string;
  sender: 'user' | 'admin'; // UI compat
  senderRole?: MessageSenderRole;
  senderUid?: string;
  senderName: string;
  text: string;
  timestamp: string;
  createdAt?: string;
  read: boolean;
}

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email?: string;
  message?: string;
  source: 'property_modal' | 'chat' | 'whatsapp' | 'contact_form';
  propertyId?: string;
  propertyCode?: string;
  propertyTitle?: string;
  partnerId?: string;
  ownerUid?: string;
  userUid?: string;
  status: 'new' | 'contacted' | 'qualified' | 'closed';
  createdAt: string;
  updatedAt?: string;
}

export interface Favorite {
  id: string; // propertyId (under users/{uid}/favorites/{propertyId})
  userId: string;
  propertyId: string;
  createdAt: string;
}

export interface PropertyAlert {
  id: string;
  userId: string;
  name: string;
  dealType: 'todos' | DealType;
  category: string;
  categoryName?: string;
  province: string;
  municipality: string;
  bedrooms: string; // 'todos', '1', '2', '3', '4', '5+'
  currency?: CurrencyCode;
  minPrice: number | '';
  maxPrice: number | '';
  keyword: string;
  notifyChannel: 'app' | 'whatsapp' | 'email';
  active: boolean;
  createdAt: string;
  lastNotifiedAt?: string;
}

export interface AlertNotification {
  id: string;
  userId: string;
  alertId: string;
  alertName: string;
  propertyId: string;
  propertyTitle: string;
  propertyCode?: string;
  propertyPrice: number;
  currency?: CurrencyCode;
  propertyImage?: string;
  dealType: DealType;
  location: string;
  read: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorRole: string;
  action: string;
  targetType: 'property' | 'partner' | 'admin' | 'category' | 'location' | 'settings' | 'conversation' | 'lead' | 'media';
  targetId: string;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface PresenceState {
  state: 'online' | 'away' | 'offline';
  lastSeen: number;
}

export interface FilterState {
  keyword: string;
  dealType: 'todos' | DealType;
  category: string;
  province: string;
  municipality: string;
  currency?: 'todas' | CurrencyCode;
  minPrice: number | '';
  maxPrice: number | '';
  bedrooms: string; // 'todos', '1', '2', '3', '4', '5+'
  bathrooms: string;
  sortBy: 'recent' | 'price_asc' | 'price_desc' | 'area_desc';
}
