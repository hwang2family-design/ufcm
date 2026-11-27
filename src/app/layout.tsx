import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'MMA Promoter AI',
  description: '격투기 단체 운영 시뮬레이션 프로토타입',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" className="dark h-full">
      <body className="h-full">{children}</body>
    </html>
  );
}
