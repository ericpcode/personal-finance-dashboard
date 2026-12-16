import { loadEnv } from './config/env.js'
import { createApp } from './http/app.js'

const env = loadEnv()
const app = createApp()

app.listen(env.PORT, () => {
  console.log(`Server listening on port ${env.PORT}`)
})
