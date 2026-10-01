// A Firestore document plus its id. Field shapes differ per collection and aren't modelled yet,
// so this is the one place the app opts out of typing document fields.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDoc = { id: string; [key: string]: any };
