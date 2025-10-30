import { MongoClient, Db } from "mongodb";
import { env } from "./env";

let clientPromise: Promise<MongoClient> | null = null;

export async function getMongoClient(): Promise<MongoClient> {
  if (!clientPromise) {
    clientPromise = MongoClient.connect(env.mongodbUri, {
      appName: "creatorart-backend",
    });
  }
  return clientPromise;
}

export async function getDb(): Promise<Db> {
  const client = await getMongoClient();
  return client.db(env.mongodbDb);
}
