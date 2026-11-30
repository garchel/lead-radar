import React, { useCallback, useEffect, useState } from 'react';
import { Flame, Gauge, ShieldAlert, Clock } from 'lucide-react';

/**
 * Aquecimento do número — a rampa que já existe e até agora só era visível por API.
 *
 * Número novo que dispara no primeiro dia queima; o serviço sobe o teto de contatos novos
 * um por dia e segura a subida quando aparecem falhas ou pedidos de descadastro. Aqui isso
 * fica visível: em que dia da rampa estamos, quanto cabe hoje e o que está travando.
 */

interface Warmup {
  enabled: boolean;
  dayNumber: number;
  cap: number;
  startCap: number;
  maxCap: number;
  configuredCap: number;
  hold: string | null;
  activeDaysToMax: number;
  failures24h: number;
  optOuts24h: number;
}

interface Humanize {
  remaining: { total: number; newContacts: number };
  usage: { sentToday: number; newContactsToday: number };
  settings: { dailyTotalCap: number; dailyNewCap: number };
  windows: { prospect: { label: string }; reply: { label: string } };
  withinWindow: { prospect: boolean };
}

export const WarmupCard: React.FC = () => {
  const [warm, setWarm] = useState<Warmup | null>(null);
  const [hum, setHum] = useState<Humanize | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([
        fetch('/api/warmup').then((r) => r.json()),
        fetch('/api/whatsapp/humanize').then((r) => r.json()),
      ]);
      if (a.success) setWarm(a.state);
      if (b.success) setHum(b);
    } catch {
      /* silencioso: é painel de leitura */
    }
  }, []);

  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 60_000);
    return () => clearInterval(t);
  }, [carregar]);

  if (!warm) return null;

  const usado = hum?.usage.newContactsToday ?? 0;
  const restante = hum?.remaining.newContacts ?? warm.cap;
  const pct = warm.cap > 0 ? Math.min(100, Math.round((usado / warm.cap) * 100)) : 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <Flame className={`w-4 h-4 ${warm.enabled ? 'text-orange-500' : 'text-slate-300'}`} />
          <span className="text-sm font-bold text-slate-900">Aquecimento do número</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
              warm.enabled
                ? 'bg-orange-50 text-orange-700 border-orange-200'
                : 'bg-slate-100 text-slate-500 border-slate-200'
            }`}
          >
            {warm.enabled ? `dia ${warm.dayNumber} da rampa` : 'desligado'}
          </span>
        </div>

        <span className="text-sm text-slate-600">
          hoje cabem <b className="text-slate-900">{warm.cap}</b> contatos novos
          {hum && (
            <>
              {' '}
              · <b className="text-slate-900">{usado}</b> usados · restam{' '}
              <b className="text-slate-900">{restante}</b>
            </>
          )}
        </span>

        <span className="text-xs text-slate-500 inline-flex items-center gap-1">
          <Gauge className="w-3.5 h-3.5" /> sobe +1/dia até {warm.maxCap} · faltam {warm.activeDaysToMax} dias ativos
        </span>

        {hum && (
          <span className={`text-xs inline-flex items-center gap-1 ${hum.withinWindow.prospect ? 'text-slate-500' : 'text-amber-700'}`}>
            <Clock className="w-3.5 h-3.5" /> {hum.windows.prospect.label}
          </span>
        )}

        {(warm.hold || warm.optOuts24h > 0 || warm.failures24h >= 3) && (
          <span className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 inline-flex items-center gap-1">
            <ShieldAlert className="w-3.5 h-3.5" />
            {warm.hold || `${warm.failures24h} falha(s) e ${warm.optOuts24h} pedido(s) de saída em 24h — teto travado`}
          </span>
        )}
      </div>

      <div className="mt-3 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
        <div
          className={`h-full ${pct >= 100 ? 'bg-rose-500' : 'bg-orange-400'}`}
          style={{ width: `${Math.min(100, Math.max(2, pct))}%` }}
        />
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        Conta apenas <b>contato novo</b> (primeira mensagem para alguém). Responder quem escreveu não gasta esse teto.
        Total do dia: {hum?.settings.dailyTotalCap ?? '—'} mensagens.
      </p>
    </div>
  );
};
