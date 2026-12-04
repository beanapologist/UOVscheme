'use client'

import { useAccount, useConnect, useDisconnect } from 'wagmi'
import { useWallet } from '@solana/wallet-adapter-react'
import { WalletMultiButton } from '@solana/wallet-adapter-react-ui'
import { useState } from 'react'

type WalletType = 'ethereum' | 'solana'

export function WalletConnectSection() {
  const [selectedWallet, setSelectedWallet] = useState<WalletType>('ethereum')
  
  const { address: ethAddress, isConnected: isEthConnected } = useAccount()
  const { connect: ethConnect, connectors: ethConnectors } = useConnect()
  const { disconnect: ethDisconnect } = useDisconnect()
  
  const { publicKey: solPublicKey, connected: isSolConnected, disconnect: solDisconnect } = useWallet()

  const handleEthConnect = () => {
    const injectedConnector = ethConnectors.find(c => c.id === 'injected')
    if (injectedConnector) {
      ethConnect({ connector: injectedConnector })
    }
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-8 mb-8">
      <h2 className="text-2xl font-bold mb-6 text-gray-900 dark:text-white">
        Connect Your Wallet
      </h2>

      <div className="mb-6">
        <div className="flex gap-4 mb-6">
          <button
            onClick={() => setSelectedWallet('ethereum')}
            className={`flex-1 py-3 px-6 rounded-lg font-semibold transition-colors ${
              selectedWallet === 'ethereum'
                ? 'bg-blue-600 text-white'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
            }`}
          >
            Ethereum / EVM
          </button>
          <button
            onClick={() => setSelectedWallet('solana')}
            className={`flex-1 py-3 px-6 rounded-lg font-semibold transition-colors ${
              selectedWallet === 'solana'
                ? 'bg-purple-600 text-white'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
            }`}
          >
            Solana
          </button>
        </div>

        {selectedWallet === 'ethereum' && (
          <div className="space-y-4">
            {isEthConnected ? (
              <div className="p-4 bg-green-50 dark:bg-green-900/20 rounded-lg">
                <p className="text-sm text-gray-600 dark:text-gray-300 mb-2">Connected Address:</p>
                <p className="font-mono text-sm break-all text-gray-900 dark:text-white mb-4">
                  {ethAddress}
                </p>
                <button
                  onClick={() => ethDisconnect()}
                  className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <button
                onClick={handleEthConnect}
                className="w-full py-3 px-6 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-semibold"
              >
                Connect Ethereum Wallet
              </button>
            )}
          </div>
        )}

        {selectedWallet === 'solana' && (
          <div className="space-y-4">
            {isSolConnected ? (
              <div className="p-4 bg-green-50 dark:bg-green-900/20 rounded-lg">
                <p className="text-sm text-gray-600 dark:text-gray-300 mb-2">Connected Address:</p>
                <p className="font-mono text-sm break-all text-gray-900 dark:text-white mb-4">
                  {solPublicKey?.toBase58()}
                </p>
                <button
                  onClick={() => solDisconnect()}
                  className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <div className="solana-wallet-button">
                <WalletMultiButton />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="mt-6 p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
        <p className="text-sm text-gray-700 dark:text-gray-300">
          <strong>Note:</strong> Your wallet address will be used to generate a unique agent DID (Decentralized Identifier)
          backed by post-quantum UOV signatures. All agent actions will be cryptographically verifiable.
        </p>
      </div>
    </div>
  )
}
