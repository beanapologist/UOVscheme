'use client'

import { ReactNode } from 'react'
import { EthereumWalletProvider } from './WalletProvider'
import { SolanaWalletProvider } from './SolanaWalletProvider'

export function MultiChainWalletProvider({ children }: { children: ReactNode }) {
  return (
    <EthereumWalletProvider>
      <SolanaWalletProvider>
        {children}
      </SolanaWalletProvider>
    </EthereumWalletProvider>
  )
}
