'use client';

import React, { useState } from 'react';
import Header from '@/components/Header';
import MyBookings from '@/components/MyBookings';
import AuthModal from '@/components/AuthModal';

export default function MyRidesPage() {
  const [isAuthOpen, setIsAuthOpen] = useState(false);

  return (
    <div className="min-h-screen bg-[#f4f7f8] flex flex-col">
      <Header />
      <main className="flex-1">
        <MyBookings onOpenLogin={() => setIsAuthOpen(true)} />
      </main>

      <AuthModal
        isOpen={isAuthOpen}
        initialMode="login"
        onClose={() => setIsAuthOpen(false)}
        onSuccess={() => setIsAuthOpen(false)}
      />
    </div>
  );
}
