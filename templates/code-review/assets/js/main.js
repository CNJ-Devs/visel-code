import { start } from './app.js'

start().then(app => { globalThis.codeReview = app }).catch(error => {
  const root = document.getElementById('app')
  if (root) root.textContent = 'Review data could not be loaded: ' + (error && error.message ? error.message : String(error))
  throw error
})
