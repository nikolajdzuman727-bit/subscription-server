import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

interface Client { id: number; fullName: string; phone: string }
interface Plan { id: number; name: string; visits: number | null; durationDays: number; price: number }
interface Subscription {
  id: number; clientId: number; planId: number;
  startDate: string; endDate: string;
  remaining: number | null; frozen: boolean;
}
interface Visit { id: number; subscriptionId: number; at: string }
type Status = 'active' | 'expired' | 'exhausted' | 'frozen';

export function statusOf(s: Subscription, now: Date): Status {
  if (s.frozen) return 'frozen';
  if (now > new Date(s.endDate)) return 'expired';
  if (s.remaining !== null && s.remaining <= 0) return 'exhausted';
  return 'active';
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isPosInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

export function createApp(clock: () => Date = () => new Date()) {
  const clients: Client[] = [];
  const plans: Plan[] = [];
  const subs: Subscription[] = [];
  const visits: Visit[] = [];
  const seq = { client: 1, plan: 1, sub: 1, visit: 1 };

  const view = (s: Subscription) => ({ ...s, status: statusOf(s, clock()) });
  const findSub = (id: string) => {
    const s = subs.find((x) => x.id === Number(id));
    if (!s) throw new HttpError(404, 'Абонемент не найден');
    return s;
  };

  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/health', (_req, res) => res.json({ ok: true }));

  app.get('/clients', (_req, res) => res.json(clients));
  app.post('/clients', (req, res) => {
    const { fullName, phone } = req.body ?? {};
    if (!isStr(fullName)) throw new HttpError(400, 'fullName обязателен');
    const c: Client = { id: seq.client++, fullName: fullName.trim(), phone: isStr(phone) ? phone.trim() : '' };
    clients.push(c);
    res.status(201).json(c);
  });
  app.get('/clients/:id/subscriptions', (req, res) => {
    const id = Number(req.params.id);
    if (!clients.some((c) => c.id === id)) throw new HttpError(404, 'Клиент не найден');
    res.json(subs.filter((s) => s.clientId === id).map(view));
  });

  app.get('/plans', (_req, res) => res.json(plans));
  app.post('/plans', (req, res) => {
    const { name, visits: v, durationDays, price } = req.body ?? {};
    if (!isStr(name)) throw new HttpError(400, 'name обязателен');
    if (v !== null && v !== undefined && !isPosInt(v)) throw new HttpError(400, 'visits: положительное целое или null');
    if (!isPosInt(durationDays)) throw new HttpError(400, 'durationDays: положительное целое');
    if (typeof price !== 'number' || price < 0) throw new HttpError(400, 'price: число >= 0');
    const p: Plan = { id: seq.plan++, name: name.trim(), visits: v ?? null, durationDays, price };
    plans.push(p);
    res.status(201).json(p);
  });

  app.post('/subscriptions', (req, res) => {
    const { clientId, planId, startDate } = req.body ?? {};
    const client = clients.find((c) => c.id === clientId);
    if (!client) throw new HttpError(404, 'Клиент не найден');
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new HttpError(404, 'Тип абонемента не найден');
    const start = startDate ? new Date(startDate) : clock();
    if (isNaN(start.getTime())) throw new HttpError(400, 'startDate некорректна');
    const end = new Date(start.getTime() + plan.durationDays * 86400000);
    const s: Subscription = {
      id: seq.sub++, clientId, planId,
      startDate: start.toISOString(), endDate: end.toISOString(),
      remaining: plan.visits, frozen: false,
    };
    subs.push(s);
    res.status(201).json(view(s));
  });

  app.get('/subscriptions/:id', (req, res) => res.json(view(findSub(req.params.id))));

  app.post('/subscriptions/:id/freeze', (req, res) => {
    const s = findSub(req.params.id);
    s.frozen = true;
    res.json(view(s));
  });
  app.post('/subscriptions/:id/unfreeze', (req, res) => {
    const s = findSub(req.params.id);
    s.frozen = false;
    res.json(view(s));
  });

  app.post('/subscriptions/:id/visits', (req, res) => {
    const s = findSub(req.params.id);
    const now = clock();
    const st = statusOf(s, now);
    if (st !== 'active') throw new HttpError(409, `Посещение невозможно: абонемент ${st}`);
    if (s.remaining !== null) s.remaining -= 1;
    const v: Visit = { id: seq.visit++, subscriptionId: s.id, at: now.toISOString() };
    visits.push(v);
    res.status(201).json({ visit: v, subscription: view(s) });
  });
  app.get('/subscriptions/:id/visits', (req, res) => {
    const s = findSub(req.params.id);
    res.json(visits.filter((v) => v.subscriptionId === s.id));
  });

  app.use((_req, _res, next) => next(new HttpError(404, 'Не найдено')));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return res.status(err.status).json({ message: err.message });
    if (err instanceof SyntaxError) return res.status(400).json({ message: 'Некорректный JSON' });
    console.error(err);
    res.status(500).json({ message: 'Внутренняя ошибка' });
  });

  return app;
}
