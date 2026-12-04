'use client'

import { ReactNode } from 'react'
import { MultiChainWalletProvider } from './MultiChainWalletProvider'

export function ClientProviders({ children }: { children: ReactNode }) {
  return (
    <MultiChainWalletProvider>
      {children}
    </MultiChainWalletProvider>
  )
}
