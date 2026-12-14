import { mount } from 'svelte'
import './tokens.lab.css'
import App from './App.svelte'

mount(App, {
  target: document.getElementById('app')!,
})
