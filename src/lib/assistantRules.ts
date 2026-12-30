import type { Property, SiteSettings } from '../types';
import { formatCurrency } from './formatters';

export interface AssistantReply {
  text: string;
  suggestHandoff?: boolean;
}

/**
 * Deterministic Assistant v1.
 * Answers strictly from real catalog data and SiteSettings.
 * NEVER invents prices, addresses, availability, or contact numbers.
 */
export function buildDeterministicAssistantReply(params: {
  query: string;
  attachedProperty?: Property | null;
  properties: Property[];
  settings?: SiteSettings | null;
}): AssistantReply {
  const q = params.query.toLowerCase().trim();
  const { attachedProperty, properties, settings } = params;
  const available = properties.filter((p) => p.status === 'disponivel');

  // 1. Price / currency inquiry
  if (/(pre[çc]o|valor|custa|quanto|negoci[aá]vel)/.test(q)) {
    if (attachedProperty) {
      const priceStr = formatCurrency(attachedProperty.price, attachedProperty.currency);
      const neg = attachedProperty.isNegotiable ? ' (valor negociável)' : '';
      return {
        text: `O imóvel "${attachedProperty.title}" (Ref. ${attachedProperty.code}) está listado por ${priceStr}${neg}. Deseja falar com um consultor para agendar visita ou proposta?`,
        suggestHandoff: true,
      };
    }
    if (available.length === 0) {
      return {
        text: 'De momento não existem imóveis disponíveis no catálogo público para informar valores. Um consultor pode ajudá-lo diretamente.',
        suggestHandoff: true,
      };
    }
    return {
      text: `Temos ${available.length} imóvel(is) disponível(is) com valores indicados em cada ficha (AOA, USD ou EUR conforme o anúncio). Indique a referência, província ou tipo de negócio (venda/arrendamento) para detalharmos.`,
    };
  }

  // 2. Contact / WhatsApp / schedule / address
  if (/(contacto|contato|telefone|whatsapp|hor[aá]rio|onde ficam|morada|endere[çc]o|visita|agendar)/.test(q)) {
    const lines: string[] = [];
    if (settings?.phone) lines.push(`Telefone: ${settings.phone}`);
    if (settings?.whatsapp) lines.push(`WhatsApp: ${settings.whatsapp}`);
    if (settings?.email) lines.push(`Email: ${settings.email}`);
    if (settings?.address) lines.push(`Endereço: ${settings.address}`);
    if (settings?.workingHours) lines.push(`Horário: ${settings.workingHours}`);
    if (lines.length === 0) {
      return {
        text: 'Posso encaminhar o seu pedido diretamente para um consultor da A.PANZO.',
        suggestHandoff: true,
      };
    }
    return {
      text: `Contactos oficiais A.PANZO:\n${lines.join('\n')}\nSe preferir, deixe o seu número aqui para agendamento.`,
      suggestHandoff: true,
    };
  }

  // 3. Availability / catalog summary
  if (/(dispon[ií]ve|arrendar|arrendamento|comprar|venda|trespasse|quartos|t\d|talatona|luanda|benguela)/.test(q)) {
    const wantArrendamento = /(arrendar|arrendamento)/.test(q);
    const wantVenda = /(comprar|venda)/.test(q);
    const wantTrespasse = /trespasse/.test(q);

    const matches = available.filter((p) => {
      if (wantArrendamento && p.dealType !== 'arrendamento') return false;
      if (wantVenda && p.dealType !== 'venda') return false;
      if (wantTrespasse && p.dealType !== 'trespasse') return false;
      const roomMatch = q.match(/\bt([1-6])\b/);
      if (roomMatch && p.bedrooms !== Number(roomMatch[1])) return false;
      if (q.includes('talatona') && !`${p.municipality} ${p.neighborhood}`.toLowerCase().includes('talatona')) return false;
      if (q.includes('luanda') && !p.province.toLowerCase().includes('luanda')) return false;
      if (q.includes('benguela') && !p.province.toLowerCase().includes('benguela')) return false;
      return true;
    });

    if (matches.length === 0) {
      return {
        text: 'Não encontrámos imóveis disponíveis que correspondam exatamente a esse critério no momento. Pode criar um alerta gratuito na sua conta ou falar com um consultor.',
        suggestHandoff: true,
      };
    }

    const preview = matches
      .slice(0, 3)
      .map(
        (p) =>
          `• ${p.title} (${p.code}) — ${formatCurrency(p.price, p.currency)} (${p.municipality || p.province})`
      )
      .join('\n');

    return {
      text: `Encontrámos ${matches.length} imóvel(is) disponível(is):\n${preview}${
        matches.length > 3 ? `\n...e mais ${matches.length - 3} no catálogo.` : ''
      }`,
    };
  }

  // 4. Fallback handoff
  return {
    text: 'A sua mensagem foi registada para a equipa A.PANZO. Um consultor responderá assim que estiver disponível.',
    suggestHandoff: true,
  };
}
