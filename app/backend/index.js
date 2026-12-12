const express = require('express')

const app = express()
const port = 5000

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*')
  res.header('Access-Control-Allow-Headers', 'Content-Type')
  next()
})

app.get('/api/message', (req, res) => {
  res.json({ message: 'Hello from the Express backend!' })
})

app.listen(port, () => {
  console.log(`Backend server running at http://localhost:${port}`)
})