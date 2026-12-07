/** Validation errors keyed by attribute, mirroring ActiveModel::Errors serialization. */
export type Errors = Record<string, string[]>;

const presence = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';

export function validateSignUp(params: {
  username?: unknown;
  email?: unknown;
  password?: unknown;
  passwordConfirmation?: unknown;
}): Errors {
  const errors: Errors = {};
  const { username, email, password, passwordConfirmation } = params;

  if (!presence(username)) errors['username'] = ["can't be blank"];
  else if (String(username).length > 150) errors['username'] = ['is too long (maximum is 150 characters)'];

  if (!presence(email)) errors['email'] = ["can't be blank"];
  else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email))) errors['email'] = ['is invalid'];

  if (!presence(password)) {
    errors['password'] = ["can't be blank"];
  } else {
    const messages: string[] = [];
    if (String(password).length < 6) messages.push('is too short (minimum is 6 characters)');
    if (String(password).length > 128) messages.push('is too long (maximum is 128 characters)');
    if (passwordConfirmation !== undefined && password !== passwordConfirmation) {
      messages.push("doesn't match confirmation");
    }
    if (messages.length > 0) errors['password'] = messages;
  }

  return errors;
}

function checkLength(value: string | null | undefined, field: string, min: number, max: number, errors: Errors): boolean {
  if (!presence(value)) {
    errors[field] = ["can't be blank"];
    return false;
  }
  const text = String(value);
  if (text.length < min) {
    errors[field] = [`is too short (minimum is ${min} characters)`];
    return false;
  }
  if (text.length > max) {
    errors[field] = [`is too long (maximum is ${max} characters)`];
    return false;
  }
  return true;
}

function checkCount(value: unknown, field: string, min: number, errors: Errors): boolean {
  if (!presence(value)) {
    errors[field] = ["can't be blank"];
    return false;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < min) {
    errors[field] = [`must be greater than or equal to ${min}`];
    return false;
  }
  return true;
}

export interface PlaceParams {
  cityId?: unknown;
  name?: unknown;
  imageUrl?: unknown;
  description?: unknown;
}

export interface DetailParams {
  placeType?: unknown;
  bedrooms?: unknown;
  beds?: unknown;
  bathrooms?: unknown;
  propertyType?: unknown;
  price?: unknown;
}

export function validatePlace(place: PlaceParams, details?: DetailParams | null): Errors {
  const errors: Errors = {};
  const nameOk = checkLength(place.name == null ? null : String(place.name), 'name', 3, 255, errors);

  if (!presence(place.imageUrl)) errors['image_url'] = ["can't be blank"];
  else if (!new RegExp('^https?://\\S+$').test(String(place.imageUrl))) {
    errors['image_url'] = ['Invalid URL format'];
  }

  checkLength(place.description == null ? null : String(place.description), 'description', 3, 255, errors);
  if (!presence(place.cityId)) errors['city'] = ["can't be blank"];
  void nameOk;

  if (details) {
    if (!presence(details.placeType)) errors['place_type'] = ["can't be blank"];
    checkCount(details.bedrooms, 'bedrooms', 1, errors);
    checkCount(details.beds, 'beds', 1, errors);
    checkCount(details.bathrooms, 'bathrooms', 1, errors);
    if (!presence(details.propertyType)) errors['property_type'] = ["can't be blank"];
    checkCount(details.price, 'price', 0, errors);
  }

  return errors;
}

/** Validates a reservation; `today` is the local date as `YYYY-MM-DD`. */
export function validateReservation(params: { placeId?: unknown; scheduleDate?: unknown }, today: string): Errors {
  const errors: Errors = {};
  if (!presence(params.placeId)) errors['place'] = ["can't be blank"];
  if (!presence(params.scheduleDate)) {
    errors['schedule_date'] = ["can't be blank"];
  } else if (String(params.scheduleDate) < today) {
    errors['schedule_date'] = ['must be in the future'];
  }
  return errors;
}

/** Joins error messages the way Rails renders them in a sentence. */
export function fullMessages(errors: Errors): string[] {
  const attributeLabel = (key: string): string =>
    key === 'image_url'
      ? 'Image url'
      : key
          .split('_')
          .map((part, index) => (index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
          .join(' ');
  const messages: string[] = [];
  for (const [key, list] of Object.entries(errors)) {
    for (const message of list) messages.push(`${attributeLabel(key)} ${message}`);
  }
  return messages;
}
