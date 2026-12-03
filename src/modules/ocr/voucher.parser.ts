export interface ParsedVoucher {
  wallet: 'YAPE' | 'PLIN' | 'TRANSFERENCIA' | 'OTRO';
  amount: number | null;
  operationCode: string | null;
  dateText: string | null;
  recipient: string | null;
  rawText: string;
}

export function parseVoucherText(rawText: string): ParsedVoucher {
  const normalized = rawText.replace(/\r/g, '');
  const lower = normalized.toLowerCase();

  let wallet: ParsedVoucher['wallet'] = 'OTRO';
  if (/yape|yapeaste|yapeo|bcp/i.test(lower)) {
    wallet = 'YAPE';
  } else if (/plin|plineaste|interbank|bbva|scotiabank|banbif/i.test(lower)) {
    wallet = 'PLIN';
  } else if (/transferencia|cci|cuenta/i.test(lower)) {
    wallet = 'TRANSFERENCIA';
  }

  let amount: number | null = null;
  const amountMatches = [
    ...normalized.matchAll(/(?:S\/|S\.|PEN)\s*([0-9]{1,5}(?:[.,][0-9]{1,2})?)/gi),
  ];
  for (const m of amountMatches) {
    const num = Number(m[1].replace(',', '.'));
    if (Number.isFinite(num) && num > 0) {
      amount = Number(num.toFixed(2));
      break;
    }
  }

  let operationCode: string | null = null;
  const opPatterns = [
    /(?:n[°ºo.]?\s*de\s*operaci[oó]n|n[úu]mero\s*de\s*operaci[oó]n|operaci[oó]n|constancia|voucher)\s*[:#-]?\s*([A-Z0-9-]{4,20})/i,
    /(?:c[oó]digo\s*de\s*operaci[oó]n|cod\.?\s*op\.?)\s*[:#-]?\s*([A-Z0-9-]{4,20})/i,
  ];
  for (const re of opPatterns) {
    const match = normalized.match(re);
    if (match?.[1]) {
      operationCode = match[1].trim().toUpperCase();
      break;
    }
  }
  if (!operationCode) {
    const fallbackDigits = normalized.match(/\b(\d{6,10})\b/);
    if (fallbackDigits?.[1]) {
      operationCode = fallbackDigits[1];
    }
  }

  let dateText: string | null = null;
  const dateMatch =
    normalized.match(
      /\b(\d{1,2}\s+(?:ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z.]*\s+\d{4}(?:\s*[-–]\s*\d{1,2}:\d{2}\s*(?:a\.?\s*m\.?|p\.?\s*m\.?|am|pm)?)?)/i,
    ) ??
    normalized.match(/\b(\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s+\d{1,2}:\d{2})?)/);
  if (dateMatch?.[1]) {
    dateText = dateMatch[1].trim();
  }

  let recipient: string | null = null;
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    if (/^(?:para|destinatario|enviaste\s+a|a\s+favor\s+de)/i.test(lines[i])) {
      const sameLine = lines[i].replace(/^(?:para|destinatario|enviaste\s+a|a\s+favor\s+de)\s*[:\-]?\s*/i, '').trim();
      recipient = sameLine || lines[i + 1] || null;
      break;
    }
  }

  return {
    wallet,
    amount,
    operationCode,
    dateText,
    recipient,
    rawText: normalized.slice(0, 800),
  };
}
