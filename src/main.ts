import './lang.ts';
import { mount } from 'svelte';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.cburnett.css';
import './app.css';
import App from './App.svelte';
mount(App, { target: document.getElementById('app')! });
