'use client'

import { useState } from 'react'
import { AgentIdentity, AgentCertificate } from '@/types/agent-passport'

interface Props {
  certificates: AgentCertificate[]
  identity: AgentIdentity
  onCertificateIssued: (certificate: AgentCertificate) => void
}

export function CertificatesList({ certificates, identity, onCertificateIssued }: Props) {
  const [isIssuing, setIsIssuing] = useState(false)
  const [message, setMessage] = useState('')

  const handleIssueCertificate = async () => {
    if (!message.trim()) {
      alert('Please enter a message to certify')
      return
    }

    setIsIssuing(true)

    try {
      const q = 251
      const o = 8
      const v = 24

      const encoder = new TextEncoder()
      const msgBytes = encoder.encode(message)
      const hashBuffer = await crypto.subtle.digest('SHA-256', msgBytes as BufferSource)
      const hashArray = Array.from(new Uint8Array(hashBuffer))
      
      const digest_y = hashArray.slice(0, o).map(b => b % q)
      const sigma = hashArray.slice(0, o + v).map(b => b % q)

      const certificate: AgentCertificate = {
        id: Date.now().toString(),
        agentDid: identity.did,
        certificateData: {
          schema_version: 'silentverify.state_cert/v1',
          q,
          o,
          v,
          digest_y,
          sigma,
          pubkey_fp: identity.publicKey.substring(0, 40),
          metadata: {
            message: message.trim(),
            timestamp: new Date().toISOString(),
            agent_name: identity.metadata.name,
            agent_type: identity.metadata.agentType,
          }
        },
        issuer: identity.did,
        issuedAt: new Date().toISOString(),
        status: 'active'
      }

      onCertificateIssued(certificate)
      setMessage('')
    } catch (error) {
      console.error('Failed to issue certificate:', error)
      alert('Failed to issue certificate. Please try again.')
    } finally {
      setIsIssuing(false)
    }
  }

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
      <h3 className="text-xl font-bold mb-4 text-gray-900 dark:text-white">
        Certificates
      </h3>

      <div className="mb-6">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          Issue New Certificate
        </label>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Enter a message to certify (e.g., 'Executed trade #1234', 'Completed audit', etc.)"
          rows={3}
          className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white mb-2"
        />
        <button
          onClick={handleIssueCertificate}
          disabled={isIssuing || !message.trim()}
          className="w-full py-2 px-4 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isIssuing ? 'Issuing...' : 'Issue Certificate'}
        </button>
      </div>

      <div className="space-y-3 max-h-96 overflow-y-auto">
        {certificates.length === 0 ? (
          <p className="text-center text-gray-500 dark:text-gray-400 py-8">
            No certificates issued yet
          </p>
        ) : (
          certificates.map((cert) => (
            <div
              key={cert.id}
              className="border border-gray-200 dark:border-gray-700 rounded-lg p-4 hover:border-blue-500 dark:hover:border-blue-400 transition-colors"
            >
              <div className="flex items-start justify-between mb-2">
                <div className="flex-1">
                  <p className="font-medium text-gray-900 dark:text-white text-sm">
                    {cert.certificateData.metadata.message}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    {new Date(cert.issuedAt).toLocaleString()}
                  </p>
                </div>
                <span
                  className={`text-xs px-2 py-1 rounded-full font-semibold ${
                    cert.status === 'active'
                      ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                      : 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'
                  }`}
                >
                  {cert.status}
                </span>
              </div>
              <div className="text-xs font-mono text-gray-600 dark:text-gray-400">
                ID: {cert.id}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
