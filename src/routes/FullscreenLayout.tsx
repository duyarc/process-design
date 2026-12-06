import React from 'react';
import { Outlet } from 'react-router';

/**
 * Full-height workspace shell without the platform navbar for form filling & submission review.
 */
export const FullscreenLayout: React.FC = () => {
  return (
    <div className="app-container">
      <main className="main-content" style={{ padding: '1.5rem 1rem 3rem 1rem' }}>
        <Outlet />
      </main>
    </div>
  );
};
