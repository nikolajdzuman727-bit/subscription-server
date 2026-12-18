import request from 'supertest';
import { createApp, statusOf } from '../src/app';

let now = new Date('2026-01-01T10:00:00Z');
const setup = () => createApp(() => now);

async function seed(app: ReturnType<typeof createApp>, visits: number | null = 2, days = 30) {
  const c = await request(app).post('/clients').send({ fullName: 'Иван Иванов', phone: '1' });
  const p = await request(app).post('/plans').send({ name: 'Тест', visits, durationDays: days, price: 100 });
  const s = await request(app).post('/subscriptions').send({ clientId: c.body.id, planId: p.body.id });
  return { c: c.body, p: p.body, s: s.body };
}

beforeEach(() => { now = new Date('2026-01-01T10:00:00Z'); });

describe('клиенты и тарифы', () => {
  it('создаёт клиента', async () => {
    const r = await request(setup()).post('/clients').send({ fullName: ' Анна ' });
    expect(r.status).toBe(201);
    expect(r.body.fullName).toBe('Анна');
  });
  it('отклоняет клиента без имени', async () => {
    const r = await request(setup()).post('/clients').send({});
    expect(r.status).toBe(400);
  });
  it('валидирует тариф', async () => {
    const app = setup();
    expect((await request(app).post('/plans').send({ name: 'a', visits: 0, durationDays: 5, price: 1 })).status).toBe(400);
    expect((await request(app).post('/plans').send({ name: 'a', visits: 1, durationDays: 0, price: 1 })).status).toBe(400);
    expect((await request(app).post('/plans').send({ name: 'a', visits: 1, durationDays: 5, price: -1 })).status).toBe(400);
  });
});

describe('абонементы', () => {
  it('оформляет абонемент с остатком и датой окончания', async () => {
    const { s } = await seed(setup(), 5, 10);
    expect(s.remaining).toBe(5);
    expect(s.status).toBe('active');
    expect(new Date(s.endDate).getTime() - new Date(s.startDate).getTime()).toBe(10 * 86400000);
  });
  it('404 для несуществующего клиента или тарифа', async () => {
    const app = setup();
    expect((await request(app).post('/subscriptions').send({ clientId: 9, planId: 9 })).status).toBe(404);
  });
  it('список абонементов клиента', async () => {
    const app = setup();
    const { c } = await seed(app);
    const r = await request(app).get(`/clients/${c.id}/subscriptions`);
    expect(r.body).toHaveLength(1);
  });
});

describe('посещения', () => {
  it('списывает визит и пишет историю', async () => {
    const app = setup();
    const { s } = await seed(app, 2);
    const r = await request(app).post(`/subscriptions/${s.id}/visits`);
    expect(r.status).toBe(201);
    expect(r.body.subscription.remaining).toBe(1);
    const h = await request(app).get(`/subscriptions/${s.id}/visits`);
    expect(h.body).toHaveLength(1);
  });
  it('после последнего визита статус exhausted и отказ', async () => {
    const app = setup();
    const { s } = await seed(app, 1);
    await request(app).post(`/subscriptions/${s.id}/visits`);
    expect((await request(app).get(`/subscriptions/${s.id}`)).body.status).toBe('exhausted');
    expect((await request(app).post(`/subscriptions/${s.id}/visits`)).status).toBe(409);
  });
  it('безлимит не уменьшает остаток', async () => {
    const app = setup();
    const { s } = await seed(app, null);
    for (let i = 0; i < 3; i++) await request(app).post(`/subscriptions/${s.id}/visits`);
    const r = await request(app).get(`/subscriptions/${s.id}`);
    expect(r.body.remaining).toBeNull();
    expect(r.body.status).toBe('active');
  });
  it('отказ по истёкшему сроку', async () => {
    const app = setup();
    const { s } = await seed(app, 5, 1);
    now = new Date('2026-01-05T10:00:00Z');
    const r = await request(app).post(`/subscriptions/${s.id}/visits`);
    expect(r.status).toBe(409);
    expect((await request(app).get(`/subscriptions/${s.id}`)).body.status).toBe('expired');
  });
  it('заморозка блокирует, разморозка возвращает', async () => {
    const app = setup();
    const { s } = await seed(app, 3);
    await request(app).post(`/subscriptions/${s.id}/freeze`);
    expect((await request(app).post(`/subscriptions/${s.id}/visits`)).status).toBe(409);
    await request(app).post(`/subscriptions/${s.id}/unfreeze`);
    expect((await request(app).post(`/subscriptions/${s.id}/visits`)).status).toBe(201);
  });
  it('404 для неизвестного абонемента', async () => {
    expect((await request(setup()).post('/subscriptions/99/visits')).status).toBe(404);
  });
});

describe('statusOf', () => {
  it('приоритет: frozen выше expired', () => {
    const s = { id: 1, clientId: 1, planId: 1, startDate: '2026-01-01T00:00:00Z',
      endDate: '2026-01-02T00:00:00Z', remaining: 1, frozen: true };
    expect(statusOf(s, new Date('2026-02-01'))).toBe('frozen');
  });
});
