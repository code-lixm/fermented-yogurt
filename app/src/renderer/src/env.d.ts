/// <reference types="vite/client" />
import type { FermentedYogurtApi } from '../../shared/types'

declare global {
  interface Window { fermentedYogurt: FermentedYogurtApi }
}
