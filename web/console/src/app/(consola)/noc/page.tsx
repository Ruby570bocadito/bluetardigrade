'use client'

// bluetardigrade · Modo NOC: the read-only wall rotation, on its own page
// so a wall monitor can open /noc directly. It has no rail or top bar of
// the command center: the wall carries its own.
import '@/components/v2/v2.css'
import { MotionConfig } from 'motion/react'
import { V2Providers } from '@/components/v2/providers'
import { NocView } from '@/components/v2/noc/noc-view'

export default function NocPage() {
  return (
    <V2Providers>
      <MotionConfig reducedMotion="user">
        <NocView />
      </MotionConfig>
    </V2Providers>
  )
}
