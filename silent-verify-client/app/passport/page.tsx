import { Suspense } from 'react'
import { PassportDashboard } from '@/components/blocks/passport/PassportDashboard'
import { WalletConnectSection } from '@/components/blocks/passport/WalletConnectSection'

export default function PassportPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-gray-50 to-white dark:from-gray-900 dark:to-gray-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="text-center mb-12">
          <h1 className="text-4xl font-bold text-gray-900 dark:text-white mb-4">
            Agent Passport
          </h1>
          <p className="text-xl text-gray-600 dark:text-gray-300 max-w-3xl mx-auto">
            Create verifiable agent identities with post-quantum cryptography.
            Connect your wallet to generate a decentralized identifier (DID) and start building your agent&apos;s paper trail.
          </p>
        </div>

        <Suspense fallback={<div className="text-center">Loading...</div>}>
          <WalletConnectSection />
        </Suspense>

        <Suspense fallback={<div className="text-center mt-8">Loading dashboard...</div>}>
          <PassportDashboard />
        </Suspense>
      </div>
    </div>
  )
}
