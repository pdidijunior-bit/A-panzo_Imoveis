import { Timestamp } from 'firebase/firestore';
import type {
  AlertNotification,
  Category,
  Conversation,
  CurrencyCode,
  DealType,
  LocationConfig,
  MediaItem,
  Message,
  PartnerProfile,
  Property,
  PropertyAlert,
  PropertyCondition,
  PropertyStatus,
  SiteSettings,
} from '../types';
import { isBase64DataUrl, sanitizeText, sanitizeUrl } from './sanitizer';
import { parseVideoSource } from './videoUtils';

export function timestampToIso(value: unknown, fallback?: string): string {
  if (!value) return fallback || new Date().toISOString();
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const sec = Number((value as { seconds: number }).seconds);
    if (Number.isFinite(sec)) return new Date(sec * 1000).toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return fallback || new Date().toISOString();
}

export function normalizeCode(code?: string): string {
  const clean = (code || '').trim().toUpperCase();
  if (!clean) {
    return `APZ-${Math.floor(100000 + Math.random() * 900000)}`;
  }
  if (clean.startsWith('ALI-')) {
    return `APZ-${clean.slice(4)}`;
  }
  return clean;
}

export function stripBase64Images(images?: string[]): string[] {
  if (!Array.isArray(images)) return [];
  return images
    .filter((url) => typeof url === 'string' && !isBase64DataUrl(url))
    .map((url) => sanitizeUrl(url, false))
    .filter((url) => url.startsWith('https://'))
    .slice(0, 20);
}

export function sanitizeMediaArray(media?: MediaItem[]): MediaItem[] {
  if (!Array.isArray(media)) return [];
  return media
    .filter((m) => m && typeof m.url === 'string' && !isBase64DataUrl(m.url))
    .map((m, idx) => ({
      id: sanitizeText(m.id || `m-${idx}`),
      url: sanitizeUrl(m.url, true),
      thumbUrl: sanitizeUrl(m.thumbUrl || m.url, true),
      key: sanitizeText(m.key || ''),
      thumbKey: m.thumbKey ? sanitizeText(m.thumbKey) : undefined,
      mimeType: sanitizeText(m.mimeType || 'image/webp'),
      width: Number.isFinite(m.width) ? m.width : undefined,
      height: Number.isFinite(m.height) ? m.height : undefined,
      sizeBytes: Number.isFinite(m.sizeBytes) ? m.sizeBytes : undefined,
      order: Number.isFinite(m.order) ? m.order : idx,
    }))
    .filter((m) => Boolean(m.url))
    .slice(0, 20);
}

export function buildPropertyLocationText(p: {
  province?: string;
  municipality?: string;
  neighborhood?: string;
}): string {
  return [p.neighborhood, p.municipality, p.province]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(', ');
}

export function mapDocToProperty(id: string, data: Record<string, unknown>): Property {
  const media = sanitizeMediaArray(data.media as MediaItem[] | undefined);
  const rawImages = Array.isArray(data.images) ? (data.images as string[]) : [];
  const images =
    media.length > 0 ? media.map((m) => m.url) : stripBase64Images(rawImages);
  const videoUrl = typeof data.videoUrl === 'string' && data.videoUrl.trim() ? data.videoUrl.trim() : null;
  const parsedVideo = parseVideoSource(videoUrl);
  const hasVideo = parsedVideo.type !== 'none';
  const isFeatured = Boolean(data.featured ?? data.isFeatured);
  const parkingSpaces = Number(data.parking ?? data.parkingSpaces ?? 0) || 0;
  const currency: CurrencyCode =
    data.currency === 'USD' || data.currency === 'EUR' ? data.currency : 'AOA';
  const dealType: DealType =
    data.dealType === 'arrendamento' || data.dealType === 'trespasse' ? data.dealType : 'venda';
  const condition: PropertyCondition =
    data.condition === 'novo' ||
    data.condition === 'em_construcao' ||
    data.condition === 'remodelado'
      ? data.condition
      : 'usado';
  const status: PropertyStatus =
    data.status === 'reservado' || data.status === 'vendido' || data.status === 'arrendado'
      ? data.status
      : 'disponivel';

  return {
    id,
    title: String(data.title || ''),
    code: normalizeCode(typeof data.code === 'string' ? data.code : undefined),
    dealType,
    category: String(data.categorySlug || data.category || ''),
    categorySlug: String(data.categorySlug || data.category || ''),
    categoryName: String(data.categoryName || ''),
    price: Number(data.price || 0),
    currency,
    isNegotiable: Boolean(data.isNegotiable),
    province: String(data.province || ''),
    municipality: String(data.municipality || ''),
    neighborhood: String(data.neighborhood || ''),
    location:
      typeof data.location === 'string' && data.location.trim()
        ? data.location
        : buildPropertyLocationText({
            province: String(data.province || ''),
            municipality: String(data.municipality || ''),
            neighborhood: String(data.neighborhood || ''),
          }),
    addressReference: typeof data.addressReference === 'string' ? data.addressReference : '',
    area: Number(data.area || 0),
    bedrooms: Number(data.bedrooms || 0),
    bathrooms: Number(data.bathrooms || 0),
    parkingSpaces,
    parking: parkingSpaces,
    features: Array.isArray(data.features) ? (data.features as string[]).map(String) : [],
    description: String(data.description || ''),
    condition,
    status,
    isFeatured,
    featured: isFeatured,
    images,
    media,
    videoUrl: hasVideo ? videoUrl : null,
    hasVideo,
    viewsCount: Number(data.viewsCount || 0),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    publishedBy: typeof data.publishedBy === 'string' ? data.publishedBy : undefined,
    publishedByName: typeof data.publishedByName === 'string' ? data.publishedByName : undefined,
    partnerCompanyName: typeof data.partnerCompanyName === 'string' ? data.partnerCompanyName : undefined,
    partnerId: typeof data.partnerId === 'string' ? data.partnerId : undefined,
  };
}

export function mapPropertyToFirestore(
  data: Partial<Property>,
  options: { preserveOwnerUid?: string; fallbackOwnerUid?: string } = {}
): Record<string, unknown> {
  const media = sanitizeMediaArray(data.media);
  const rawImages = data.images || [];
  if (rawImages.some((u) => isBase64DataUrl(u))) {
    throw new Error(
      'Imagens Base64 não são permitidas no Firestore. Envie as fotos através do Cloudflare R2.'
    );
  }
  const images =
    media.length > 0 ? media.map((m) => m.url) : stripBase64Images(rawImages);

  const cleanVideoUrl = data.videoUrl ? data.videoUrl.trim() : null;
  if (cleanVideoUrl && parseVideoSource(cleanVideoUrl).type === 'none') {
    throw new Error(
      'Link de vídeo inválido. Use apenas links HTTPS do YouTube, Vimeo ou ficheiro MP4/WebM.'
    );
  }

  const featured = Boolean(data.featured ?? data.isFeatured);
  const parking = Math.max(0, Math.floor(Number(data.parking ?? data.parkingSpaces ?? 0) || 0));
  const ownerUid = options.preserveOwnerUid || data.ownerUid || options.fallbackOwnerUid || '';
  const province = sanitizeText(data.province || '');
  const municipality = sanitizeText(data.municipality || '');
  const neighborhood = sanitizeText(data.neighborhood || '');

  const payload: Record<string, unknown> = {
    title: sanitizeText(data.title || ''),
    code: normalizeCode(data.code),
    dealType: data.dealType || 'venda',
    category: sanitizeText(data.category || data.categorySlug || ''),
    categorySlug: sanitizeText(data.categorySlug || data.category || ''),
    categoryName: sanitizeText(data.categoryName || ''),
    price: Math.max(0, Number(data.price || 0)),
    currency: data.currency === 'USD' || data.currency === 'EUR' ? data.currency : 'AOA',
    isNegotiable: Boolean(data.isNegotiable),
    province,
    municipality,
    neighborhood,
    location: buildPropertyLocationText({ province, municipality, neighborhood }),
    addressReference: sanitizeText(data.addressReference || ''),
    area: Math.max(0, Number(data.area || 0)),
    bedrooms: Math.max(0, Math.floor(Number(data.bedrooms || 0))),
    bathrooms: Math.max(0, Math.floor(Number(data.bathrooms || 0))),
    parkingSpaces: parking,
    parking,
    features: Array.isArray(data.features)
      ? data.features.map((f) => sanitizeText(f)).filter(Boolean)
      : [],
    description: sanitizeText(data.description || ''),
    condition: data.condition || 'usado',
    status: data.status || 'disponivel',
    isFeatured: featured,
    featured,
    images,
    media,
    videoUrl: cleanVideoUrl,
    hasVideo: Boolean(cleanVideoUrl),
    ownerUid,
  };

  if (data.partnerId !== undefined) payload.partnerId = sanitizeText(data.partnerId);
  if (data.partnerCompanyName !== undefined)
    payload.partnerCompanyName = sanitizeText(data.partnerCompanyName);
  if (data.publishedBy !== undefined) payload.publishedBy = sanitizeText(data.publishedBy);
  if (data.publishedByName !== undefined)
    payload.publishedByName = sanitizeText(data.publishedByName);

  return payload;
}

export function mapDocToPartner(id: string, data: Record<string, unknown>): PartnerProfile {
  return {
    id,
    userId: String(data.userId || id),
    companyName: String(data.companyName || ''),
    nif: String(data.nif || ''),
    technicalResponsible: String(data.technicalResponsible || ''),
    email: String(data.email || ''),
    phone: String(data.phone || ''),
    address: String(data.address || ''),
    province: typeof data.province === 'string' ? data.province : undefined,
    municipality: typeof data.municipality === 'string' ? data.municipality : undefined,
    validationDocuments: String(data.validationDocuments || ''),
    status:
      data.status === 'active' || data.status === 'suspended' ? data.status : 'pending',
    verified: Boolean(data.verified ?? data.status === 'active'),
    rejectionReason: typeof data.rejectionReason === 'string' ? data.rejectionReason : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export function mapDocToCategory(id: string, data: Record<string, unknown>): Category {
  return {
    id,
    name: String(data.name || ''),
    slug: String(data.slug || id),
    type:
      data.type === 'commercial' || data.type === 'land' || data.type === 'service'
        ? data.type
        : 'residential',
    icon: typeof data.icon === 'string' ? data.icon : undefined,
    order: Number(data.order || 0),
    isActive: data.isActive !== false,
  };
}

export function mapDocToLocation(id: string, data: Record<string, unknown>): LocationConfig {
  return {
    id,
    province: String(data.province || ''),
    municipalities: Array.isArray(data.municipalities)
      ? (data.municipalities as string[]).map(String)
      : [],
    order: Number(data.order || 0),
  };
}

export function mapDocToSettings(id: string, data: Record<string, unknown>): SiteSettings {
  return {
    id,
    heroTitle: String(data.heroTitle || ''),
    heroSubtitle: String(data.heroSubtitle || ''),
    heroBannerImage:
      typeof data.heroBannerImage === 'string' && !isBase64DataUrl(data.heroBannerImage)
        ? data.heroBannerImage
        : '',
    marqueeNotice: String(data.marqueeNotice || ''),
    showMarquee: data.showMarquee !== false,
    aboutStory: String(data.aboutStory || ''),
    aboutMission: String(data.aboutMission || ''),
    aboutVision: String(data.aboutVision || ''),
    aboutValues: Array.isArray(data.aboutValues) ? (data.aboutValues as string[]).map(String) : [],
    servicesList: Array.isArray(data.servicesList)
      ? (data.servicesList as { title: string; description: string; icon: string }[])
      : [],
    phone: String(data.phone || ''),
    phone2: typeof data.phone2 === 'string' ? data.phone2 : '',
    phone3: typeof data.phone3 === 'string' ? data.phone3 : '',
    whatsapp: String(data.whatsapp || ''),
    email: String(data.email || ''),
    email2: typeof data.email2 === 'string' ? data.email2 : '',
    website: typeof data.website === 'string' ? data.website : '',
    instagram: typeof data.instagram === 'string' ? data.instagram : '',
    facebook: typeof data.facebook === 'string' ? data.facebook : '',
    address: String(data.address || ''),
    workingHours: String(data.workingHours || ''),
    logoUrl:
      typeof data.logoUrl === 'string' && !isBase64DataUrl(data.logoUrl) ? data.logoUrl : '/logo.png',
    profilePhotoUrl:
      typeof data.profilePhotoUrl === 'string' && !isBase64DataUrl(data.profilePhotoUrl)
        ? data.profilePhotoUrl
        : '',
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export function mapDocToConversation(id: string, data: Record<string, unknown>): Conversation {
  const displayName = String(data.displayName || data.clientName || 'Cliente');
  const unreadByClient = Number(data.unreadByClient ?? data.unreadByUser ?? 0);
  const propertyId = typeof data.propertyId === 'string'
    ? data.propertyId
    : typeof data.propertyInterestId === 'string'
    ? data.propertyInterestId
    : undefined;

  return {
    id,
    visitorId: String(data.visitorId || ''),
    clientName: displayName,
    displayName,
    clientPhone: typeof data.clientPhone === 'string' ? data.clientPhone : undefined,
    clientEmail: typeof data.clientEmail === 'string' ? data.clientEmail : undefined,
    status:
      data.status === 'handoff' || data.status === 'closed' ? data.status : 'open',
    lastMessage: String(data.lastMessage || ''),
    lastMessageAt: timestampToIso(data.lastMessageAt),
    unreadByAdmin: Number(data.unreadByAdmin || 0),
    unreadByUser: unreadByClient,
    unreadByClient,
    propertyInterestId: propertyId,
    propertyId,
    propertyCode: typeof data.propertyCode === 'string' ? data.propertyCode : undefined,
    propertyTitle: typeof data.propertyTitle === 'string' ? data.propertyTitle : undefined,
    assignedAdminUid: typeof data.assignedAdminUid === 'string' ? data.assignedAdminUid : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt || data.lastMessageAt),
  };
}

export function mapDocToMessage(
  id: string,
  conversationId: string,
  data: Record<string, unknown>
): Message {
  const senderRole =
    data.senderRole === 'admin' || data.senderRole === 'bot'
      ? data.senderRole
      : data.sender === 'admin'
      ? 'admin'
      : 'client';
  const iso = timestampToIso(data.createdAt || data.timestamp);

  return {
    id,
    conversationId,
    sender: senderRole === 'admin' || senderRole === 'bot' ? 'admin' : 'user',
    senderRole,
    senderUid: typeof data.senderUid === 'string' ? data.senderUid : undefined,
    senderName: String(data.senderName || (senderRole === 'admin' ? 'Equipa A.PANZO' : senderRole === 'bot' ? 'Assistente A.PANZO' : 'Cliente')),
    text: String(data.text || ''),
    timestamp: iso,
    createdAt: iso,
    read: Boolean(data.read),
  };
}

export function mapDocToAlert(id: string, userId: string, data: Record<string, unknown>): PropertyAlert {
  return {
    id,
    userId: String(data.userId || userId),
    name: String(data.name || ''),
    dealType:
      data.dealType === 'venda' || data.dealType === 'arrendamento' || data.dealType === 'trespasse'
        ? data.dealType
        : 'todos',
    category: String(data.category || 'todos'),
    categoryName: typeof data.categoryName === 'string' ? data.categoryName : undefined,
    province: String(data.province || 'todas'),
    municipality: String(data.municipality || 'todos'),
    bedrooms: String(data.bedrooms || 'todos'),
    currency:
      data.currency === 'USD' || data.currency === 'EUR' ? data.currency : 'AOA',
    minPrice:
      data.minPrice === '' || data.minPrice === null || data.minPrice === undefined
        ? ''
        : Number(data.minPrice),
    maxPrice:
      data.maxPrice === '' || data.maxPrice === null || data.maxPrice === undefined
        ? ''
        : Number(data.maxPrice),
    keyword: String(data.keyword || ''),
    notifyChannel:
      data.notifyChannel === 'whatsapp' || data.notifyChannel === 'email'
        ? data.notifyChannel
        : 'app',
    active: data.active !== false,
    createdAt: timestampToIso(data.createdAt),
    lastNotifiedAt: data.lastNotifiedAt ? timestampToIso(data.lastNotifiedAt) : undefined,
  };
}

export function mapDocToNotification(
  id: string,
  userId: string,
  data: Record<string, unknown>
): AlertNotification {
  return {
    id,
    userId: String(data.userId || userId),
    alertId: String(data.alertId || ''),
    alertName: String(data.alertName || ''),
    propertyId: String(data.propertyId || ''),
    propertyTitle: String(data.propertyTitle || ''),
    propertyCode: typeof data.propertyCode === 'string' ? data.propertyCode : undefined,
    propertyPrice: Number(data.propertyPrice || 0),
    currency:
      data.currency === 'USD' || data.currency === 'EUR' ? data.currency : 'AOA',
    propertyImage: typeof data.propertyImage === 'string' ? data.propertyImage : undefined,
    dealType:
      data.dealType === 'arrendamento' || data.dealType === 'trespasse' ? data.dealType : 'venda',
    location: String(data.location || ''),
    read: Boolean(data.read),
    createdAt: timestampToIso(data.createdAt),
  };
}
