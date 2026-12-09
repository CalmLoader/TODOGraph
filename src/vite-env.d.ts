/// <reference types="vite/client" />
import type { TodographApi } from './domain/types';

declare global {
  interface Window {
    todographApi?: TodographApi;
  }
}

export {};
