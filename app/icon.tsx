import { ImageResponse } from 'next/og';

export const size = {
  width: 64,
  height: 64,
};

export const contentType = 'image/png';
export const dynamic = 'force-static';

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          width: '100%',
          height: '100%',
          border: '1px solid #4b4d51',
          borderRadius: 14,
          background: 'linear-gradient(145deg, #202225, #08090a)',
        }}
      >
        {[18, 34, 46, 27, 39].map((height, index) => (
          <span
            key={index}
            style={{
              width: 3,
              height,
              borderRadius: 4,
              background: 'linear-gradient(#ffffff, #77797d)',
            }}
          />
        ))}
      </div>
    ),
    size,
  );
}
