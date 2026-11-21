import mongoose from 'mongoose'
import { config } from './config.js'

export async function connectDb(uri = config.MONGO_URI, timeoutMs = 5000) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: timeoutMs })
  return mongoose.connection
}

export async function disconnectDb() {
  await mongoose.disconnect()
}
