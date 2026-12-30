import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeUrl,
  escapeCsvCell,
  isBase64DataUrl,
} from '../src/lib/sanitizer';
import { parseVideoSource, isAllowedVideoUrl } from '../src/lib/videoUtils';
import { normalizeCode, stripBase64Images } from '../src/lib/firestoreMappers';
import { buildDeterministicAssistantReply } from '../src/lib/assistantRules';
import type { Property } from '../src/types';

function makeProperty(overrides: Partial<Property> = {}): Property {
  return {
    id: 'prop-1',
    code: 'APZ-101',
    title: 'Moradia T3 em Talatona',
    dealType: 'venda',
    category: 'casas-t3',
    categoryName: 'Casas T3',
    price: 85000000,
    currency: 'AOA',
    isNegotiable: true,
    province: 'Luanda',
    municipality: 'Talatona',
    neighborhood: 'Benfica',
    location: 'Benfica, Talatona, Luanda',
    area: 220,
    bedrooms: 3,
    bathrooms: 2,
    parkingSpaces: 2,
    parking: 2,
    features: ['Piscina'],
    description: 'Moradia espaçosa.',
    condition: 'novo',
    status: 'disponivel',
    isFeatured: false,
    featured: false,
    images: ['https://cdn.example.com/a.webp'],
    hasVideo: false,
    viewsCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('sanitizer', () => {
  it('blocks dangerous URL schemes', () => {
    assert.equal(sanitizeUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), '');
    assert.equal(sanitizeUrl('vbscript:msgbox(1)'), '');
    assert.equal(sanitizeUrl('https://panzoimoveis.vercel.app/imovel'), 'https://panzoimoveis.vercel.app/imovel');
  });

  it('escapes CSV formula injection prefixes', () => {
    const evil = escapeCsvCell('=CMD|\' /C calc\'!A0');
    assert.ok(evil.startsWith('"\''), `Expected formula neutralized, got ${evil}`);
    assert.equal(escapeCsvCell('Empresa "A"'), '"Empresa ""A"""');
  });

  it('detects Base64 data URLs', () => {
    assert.equal(isBase64DataUrl('data:image/png;base64,iVBORw0KGgo='), true);
    assert.equal(isBase64DataUrl('https://cdn.example.com/img.webp'), false);
  });
});

describe('videoUtils', () => {
  it('accepts allowlisted HTTPS video sources only', () => {
    assert.equal(isAllowedVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
    assert.equal(parseVideoSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ').type, 'youtube');
    assert.equal(parseVideoSource('https://vimeo.com/123456789').type, 'vimeo');
    assert.equal(isAllowedVideoUrl('https://cdn.example.com/tour.mp4'), true);
  });

  it('rejects javascript:, data:, blob:, http: and unknown hosts', () => {
    assert.equal(isAllowedVideoUrl('javascript:alert(1)'), false);
    assert.equal(isAllowedVideoUrl('data:video/mp4;base64,AAAA'), false);
    assert.equal(isAllowedVideoUrl('blob:https://panzoimoveis.vercel.app/123'), false);
    assert.equal(isAllowedVideoUrl('http://youtube.com/watch?v=dQw4w9WgXcQ'), false);
    assert.equal(isAllowedVideoUrl('https://evil.example.com/embed'), false);
  });
});

describe('firestoreMappers helpers', () => {
  it('normalizes legacy ALI- codes to APZ-', () => {
    assert.equal(normalizeCode('ALI-402'), 'APZ-402');
    assert.equal(normalizeCode('ali-999'), 'APZ-999');
    assert.equal(normalizeCode('APZ-123'), 'APZ-123');
  });

  it('strips Base64 images while keeping HTTPS URLs', () => {
    const cleaned = stripBase64Images([
      'data:image/jpeg;base64,/9j/4AAQ',
      'https://cdn.example.com/photo1.webp',
      'http://insecure.example.com/photo2.jpg',
    ]);
    assert.deepEqual(cleaned, ['https://cdn.example.com/photo1.webp']);
  });
});

describe('assistantRules', () => {
  it('returns real price and code when property is attached', () => {
    const prop = makeProperty();
    const reply = buildDeterministicAssistantReply({
      query: 'Qual é o preço?',
      attachedProperty: prop,
      properties: [prop],
    });
    assert.ok(reply.text.includes('APZ-101'));
    assert.ok(reply.text.includes('Moradia T3 em Talatona'));
    assert.equal(reply.suggestHandoff, true);
  });

  it('does not hallucinate inventory when catalog is empty', () => {
    const reply = buildDeterministicAssistantReply({
      query: 'Quanto custa?',
      properties: [],
    });
    assert.equal(reply.suggestHandoff, true);
    assert.ok(reply.text.toLowerCase().includes('não existem imóveis'));
  });
});
