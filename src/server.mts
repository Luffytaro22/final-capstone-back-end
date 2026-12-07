import http from 'node:http';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import service from './service.mjs';
import { signJwt, verifyJwt } from './lib/jwt.mjs';
import { fullMessages, validatePlace, validateReservation, validateSignUp, type Errors } from './lib/validate.mjs';

const { db } = service.load();
const orm = db.client.orm.public;
const { sessionSecret } = service.input();
const jwtSecret = sessionSecret.expose();

// --- JSON responses ---------------------------------------------------------

function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body ?? null);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed !== null && typeof parsed === 'object' ? parsed : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

const dig = (body: Record<string, unknown>, key: string): Record<string, unknown> => {
  const value = body[key];
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
};

const toInt = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
};

const today = (): string => new Date().toISOString().slice(0, 10);

// --- Serializers (attribute keys mirror Rails' as_json) ---------------------

type Row = Record<string, unknown>;

const dateOf = (row: Row, key: string): unknown => {
  const value = row[key];
  return value instanceof Date ? value.toISOString() : (value ?? null);
};

const serializeUser = (user: Row): Row => ({ id: user.id, email: user.email, username: user.username });

const serializeCity = (city: Row): Row => ({
  id: city.id,
  name: city.name ?? null,
  created_at: dateOf(city, 'createdAt'),
  updated_at: dateOf(city, 'updatedAt'),
});

const serializePlace = (place: Row, withCity = false): Row => {
  const out: Row = {
    id: place.id,
    user_id: place.userId,
    city_id: place.cityId,
    name: place.name ?? null,
    image_url: place.imageUrl ?? null,
    description: place.description ?? null,
    created_at: dateOf(place, 'createdAt'),
    updated_at: dateOf(place, 'updatedAt'),
  };
  if (withCity) {
    const city = place.city as Row | undefined;
    out['city'] = city ? { name: city.name ?? null } : null;
  }
  return out;
};

const serializeReservation = (reservation: Row, withPlace = false): Row => {
  const out: Row = {
    id: reservation.id,
    user_id: reservation.userId,
    place_id: reservation.placeId,
    schedule_date: reservation.scheduleDate ?? null,
    created_at: dateOf(reservation, 'createdAt'),
    updated_at: dateOf(reservation, 'updatedAt'),
  };
  if (withPlace) {
    const place = reservation.place as Row | undefined;
    out['place'] = place ? serializePlace(place, true) : null;
  }
  return out;
};

const serializeDetail = (detail: Row): Row => {
  const place = detail.place as Row | undefined;
  return {
    id: detail.id,
    place_id: detail.placeId,
    place_type: detail.placeType ?? null,
    bedrooms: detail.bedrooms ?? null,
    beds: detail.beds ?? null,
    bathrooms: detail.bathrooms ?? null,
    property_type: detail.propertyType ?? null,
    price: detail.price ?? null,
    created_at: dateOf(detail, 'createdAt'),
    updated_at: dateOf(detail, 'updatedAt'),
    ...(place
      ? {
          place: {
            name: place.name ?? null,
            user_id: place.userId,
            image_url: place.imageUrl ?? null,
            description: place.description ?? null,
            city: place.city ? { name: (place.city as Row).name ?? null, id: (place.city as Row).id } : null,
          },
        }
      : {}),
  };
};

const bearerToken = (userId: number, jti: string): string => {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({ sub: String(userId), jti, scp: 'user', iat: now, exp: now + 30 * 60 }, jwtSecret);
};

// --- Routes -----------------------------------------------------------------

async function route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname.replace(/\.json$/, '').replace(/\/+$/, '') || '/';
  const method = (req.method ?? 'GET').toUpperCase();
  const segments = path.split('/').filter(Boolean);

  // Health check.
  if (method === 'GET' && path === '/up') {
    res.writeHead(200);
    res.end();
    return;
  }

  // Sessions and registrations.
  if (method === 'POST' && path === '/signup') return signUp(req, res);
  if (method === 'POST' && path === '/login') return logIn(req, res);
  if (method === 'DELETE' && path === '/logout') return logOut(req, res);

  if (segments[0] === 'cities' && method === 'GET' && segments.length === 1) {
    const cities = await orm.City.all();
    sendJson(res, 200, cities.map((city) => serializeCity(city as Row)));
    return;
  }

  if (segments[0] === 'places') {
    if (method === 'GET' && segments.length === 1) {
      const cityId = toInt(url.searchParams.get('city_id'));
      const userId = toInt(url.searchParams.get('user_id'));
      const id = toInt(url.searchParams.get('id'));
      let places;
      if (cityId !== null) places = await orm.Place.where({ cityId }).include('city').all();
      else if (userId !== null) places = await orm.Place.where({ userId }).include('city').all();
      else if (id !== null) places = await orm.Place.where({ id }).include('city').all();
      else places = await orm.Place.include('city').all();
      sendJson(res, 200, places.map((place) => serializePlace(place as Row, true)));
      return;
    }
    if (method === 'GET' && segments.length === 2) {
      const place = await orm.Place.first({ id: toInt(segments[1]) });
      sendJson(res, 200, place ? serializePlace(place as Row) : null);
      return;
    }
    if (method === 'GET' && segments.length === 3 && segments[2] === 'details') {
      const detail = await orm.Detail.where({ placeId: toInt(segments[1]) })
        .include('place', (p) => p.include('city'))
        .first();
      sendJson(res, 200, detail ? serializeDetail(detail as Row) : null);
      return;
    }
  }

  // Nested under a user.
  if (segments[0] === 'users' && segments.length >= 3) {
    const userId = toInt(segments[1]);
    if (userId === null) return sendJson(res, 404, null);
    const resource = segments[2];

    if (resource === 'places') {
      if (method === 'POST' && segments.length === 3) return createPlace(req, res, userId);
      if ((method === 'PUT' || method === 'PATCH') && segments.length === 4) return updatePlace(req, res, userId, toInt(segments[3]));
      if (method === 'DELETE' && segments.length === 4) return destroyPlace(res, userId, toInt(segments[3]));
      if (method === 'GET' && segments.length === 5 && segments[4] === 'city') {
        const place = await orm.Place.where({ userId }).first({ id: toInt(segments[3]) });
        const city = place ? await orm.City.first({ id: place.cityId }) : null;
        sendJson(res, 200, city ? serializeCity(city as Row) : null);
        return;
      }
    }

    if (resource === 'reservations') {
      if (method === 'GET' && segments.length === 3) {
        const reservations = await orm.Reservation.where({ userId })
          .include('place', (p) => p.include('city'))
          .all();
        sendJson(res, 200, reservations.map((reservation) => serializeReservation(reservation as Row, true)));
        return;
      }
      if (method === 'GET' && segments.length === 4) {
        const reservation = await orm.Reservation.where({ userId }).first({ id: toInt(segments[3]) });
        sendJson(res, 200, reservation ? serializeReservation(reservation as Row) : null);
        return;
      }
      if (method === 'POST' && segments.length === 3) return createReservation(req, res, userId);
      if ((method === 'PUT' || method === 'PATCH') && segments.length === 4) return updateReservation(req, res, userId, toInt(segments[3]));
      if (method === 'DELETE' && segments.length === 4) return destroyReservation(res, userId, toInt(segments[3]));
    }
  }

  sendJson(res, 404, { error: 'Not Found' });
}

// --- Handlers ---------------------------------------------------------------

async function signUp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = dig(await readBody(req), 'user');
  const email = typeof body['email'] === 'string' ? body['email'].trim().toLowerCase() : body['email'];
  const params = {
    username: body['username'],
    email,
    password: body['password'],
    passwordConfirmation: body['password_confirmation'],
  };
  const errors = validateSignUp(params);
  if (presence(params.email) && errors['email'] === undefined) {
    const existing = await orm.User.where((user) => user.email.eq(String(params.email))).first();
    if (existing) errors['email'] = ['has already been taken'];
  }
  if (Object.keys(errors).length > 0) {
    sendJson(res, 422, { status: { message: `User couldn't be created successfully. ${fullMessages(errors).join(' and ')}` } });
    return;
  }

  const user = await orm.User.create({
    username: String(params.username),
    email: String(params.email),
    encryptedPassword: await bcrypt.hash(String(params.password), 11),
    jti: randomUUID(),
  });
  sendJson(res, 200, { status: { code: 200, message: 'Signed up successfully.' }, data: serializeUser(user as Row) }, {
    Authorization: `Bearer ${bearerToken(user.id, user.jti)}`,
  });
}

const presence = (value: unknown): boolean => value !== undefined && value !== null && value !== '';

async function logIn(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = dig(await readBody(req), 'user');
  const email = typeof body['email'] === 'string' ? body['email'].trim().toLowerCase() : undefined;
  const password = typeof body['password'] === 'string' ? body['password'] : undefined;
  const user = email ? await orm.User.where((candidate) => candidate.email.eq(email)).first() : null;
  const ok = user && password ? await bcrypt.compare(password, user.encryptedPassword) : false;
  if (!user || !ok) {
    sendJson(res, 401, { error: 'Invalid Email or password.' });
    return;
  }
  sendJson(res, 200, {
    status: { code: 200, message: 'Logged in successfully.', data: { user: serializeUser(user as Row) } },
  }, { Authorization: `Bearer ${bearerToken(user.id, user.jti)}` });
}

async function logOut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const header = req.headers['authorization'];
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
  const payload = token ? verifyJwt(token, jwtSecret) : null;
  const user = payload ? await orm.User.first({ id: toInt(payload.sub) }) : null;
  if (!user) {
    sendJson(res, 401, { status: 401, message: "Couldn't find an active session." });
    return;
  }
  await orm.User.where({ id: user.id }).update({ jti: randomUUID() });
  sendJson(res, 200, { status: 200, message: 'Logged out successfully.' });
}

async function createPlace(req: http.IncomingMessage, res: http.ServerResponse, userId: number): Promise<void> {
  const body = await readBody(req);
  const placeParams = dig(body, 'place');
  const detailParams = dig(body, 'details');
  const cityId = toInt(placeParams['city_id'] ?? placeParams['cityId']);
  const errors = validatePlace(
    { cityId, name: placeParams['name'], imageUrl: placeParams['image_url'], description: placeParams['description'] },
    {
      placeType: detailParams['place_type'],
      bedrooms: detailParams['bedrooms'],
      beds: detailParams['beds'],
      bathrooms: detailParams['bathrooms'],
      propertyType: detailParams['property_type'],
      price: detailParams['price'],
    },
  );
  const city = cityId === null ? null : await orm.City.first({ id: cityId });
  if (cityId !== null && !city) errors['city'] = ["can't be blank"];

  if (Object.keys(errors).length > 0) return sendJson(res, 422, errors);

  const place = await db.client.transaction(async (tx) => {
    const created = await tx.orm.public.Place.create({
      userId,
      cityId: cityId as number,
      name: str(placeParams['name']),
      imageUrl: str(placeParams['image_url']),
      description: str(placeParams['description']),
    });
    await tx.orm.public.Detail.create({
      placeId: created.id,
      placeType: str(detailParams['place_type']),
      bedrooms: num(detailParams['bedrooms']),
      beds: num(detailParams['beds']),
      bathrooms: num(detailParams['bathrooms']),
      propertyType: str(detailParams['property_type']),
      price: num(detailParams['price']),
    });
    return created;
  });
  const cityRow = await orm.City.first({ id: place.cityId });
  sendJson(res, 201, serializePlace({ ...place, city: cityRow } as Row, true));
}

const str = (value: unknown): string | null | undefined => (value === undefined ? undefined : value == null ? null : String(value));
const num = (value: unknown): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
};

async function updatePlace(req: http.IncomingMessage, res: http.ServerResponse, userId: number, id: number | null): Promise<void> {
  const body = await readBody(req);
  const placeParams = dig(body, 'place');
  const detailParams = dig(body, 'details');
  const place = id === null ? null : await orm.Place.where({ userId }).first({ id });
  if (!place) return sendJson(res, 422, {});

  const errors = validatePlace({
    cityId: placeParams['city_id'] ?? place.cityId,
    name: placeParams['name'] ?? place.name,
    imageUrl: placeParams['image_url'] ?? place.imageUrl,
    description: placeParams['description'] ?? place.description,
  }, null);
  if (Object.keys(errors).length > 0) return sendJson(res, 422, errors);

  const updated = await orm.Place.where({ id: place.id }).update({
    ...(placeParams['city_id'] !== undefined ? { cityId: toInt(placeParams['city_id']) as number } : {}),
    ...(placeParams['name'] !== undefined ? { name: str(placeParams['name']) } : {}),
    ...(placeParams['image_url'] !== undefined ? { imageUrl: str(placeParams['image_url']) } : {}),
    ...(placeParams['description'] !== undefined ? { description: str(placeParams['description']) } : {}),
  });
  if (detailParams && Object.keys(detailParams).length > 0) {
    const detail = await orm.Detail.where({ placeId: place.id }).first();
    if (detail) {
      await orm.Detail.where({ id: detail.id }).update({
        ...(detailParams['place_type'] !== undefined ? { placeType: str(detailParams['place_type']) } : {}),
        ...(detailParams['bedrooms'] !== undefined ? { bedrooms: num(detailParams['bedrooms']) } : {}),
        ...(detailParams['beds'] !== undefined ? { beds: num(detailParams['beds']) } : {}),
        ...(detailParams['bathrooms'] !== undefined ? { bathrooms: num(detailParams['bathrooms']) } : {}),
        ...(detailParams['property_type'] !== undefined ? { propertyType: str(detailParams['property_type']) } : {}),
        ...(detailParams['price'] !== undefined ? { price: num(detailParams['price']) } : {}),
      });
    }
  }
  sendJson(res, 200, serializePlace((updated ?? place) as Row));
}

async function destroyPlace(res: http.ServerResponse, userId: number, id: number | null): Promise<void> {
  const place = id === null ? null : await orm.Place.where({ userId }).first({ id });
  if (!place) return sendJson(res, 422, {});
  await orm.Place.where({ id: place.id }).delete();
  sendJson(res, 200, { message: 'Place deteled successfully!' });
}

async function createReservation(req: http.IncomingMessage, res: http.ServerResponse, userId: number): Promise<void> {
  const body = dig(await readBody(req), 'reservation');
  const placeId = toInt(body['place_id'] ?? body['placeId']);
  const scheduleDate = body['schedule_date'] ?? body['scheduleDate'];
  const errors = validateReservation({ placeId, scheduleDate }, today());
  const place = placeId === null ? null : await orm.Place.first({ id: placeId });
  if (placeId !== null && !place) errors['place'] = ["can't be blank"];
  if (Object.keys(errors).length > 0) {
    return sendJson(res, 422, { errors: fullMessages(errors as Errors) });
  }

  const reservation = await orm.Reservation.create({
    userId,
    placeId: placeId as number,
    scheduleDate: scheduleDate == null ? undefined : String(scheduleDate),
  });
  const withPlace = await orm.Reservation.where({ id: reservation.id })
    .include('place', (p) => p.include('city'))
    .first();
  sendJson(res, 200, serializeReservation(withPlace as Row, true));
}

async function updateReservation(req: http.IncomingMessage, res: http.ServerResponse, userId: number, id: number | null): Promise<void> {
  const body = dig(await readBody(req), 'reservation');
  const reservation = id === null ? null : await orm.Reservation.where({ userId }).first({ id });
  if (!reservation) return sendJson(res, 422, {});
  const scheduleDate = body['schedule_date'] ?? body['scheduleDate'];
  const placeId = body['place_id'] !== undefined ? toInt(body['place_id']) : reservation.placeId;
  const errors = validateReservation({ placeId, scheduleDate: scheduleDate ?? reservation.scheduleDate }, today());
  if (scheduleDate !== undefined && scheduleDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(scheduleDate))) {
    errors['schedule_date'] = ['must be in the future'];
  }
  if (Object.keys(errors).length > 0) return sendJson(res, 422, { errors: fullMessages(errors as Errors) });

  const updated = await orm.Reservation.where({ id: reservation.id }).update({
    ...(placeId !== null ? { placeId } : {}),
    ...(scheduleDate !== undefined ? { scheduleDate: scheduleDate == null ? null : String(scheduleDate) } : {}),
  });
  sendJson(res, 200, serializeReservation((updated ?? reservation) as Row));
}

async function destroyReservation(res: http.ServerResponse, userId: number, id: number | null): Promise<void> {
  const reservation = id === null ? null : await orm.Reservation.where({ userId }).first({ id });
  if (!reservation) return sendJson(res, 422, {});
  await orm.Reservation.where({ id: reservation.id }).delete();
  sendJson(res, 200, { message: 'Reservation deteled successfully!' });
}

// --- Boot -------------------------------------------------------------------

const server = http.createServer((req, res) => {
  route(req, res).catch((error: unknown) => {
    console.error(error);
    if (!res.headersSent) sendJson(res, 500, { error: 'Internal Server Error' });
    else res.end();
  });
});

server.listen(service.port(), '0.0.0.0', () => {
  console.log(`api listening on port ${service.port()}`);
});
