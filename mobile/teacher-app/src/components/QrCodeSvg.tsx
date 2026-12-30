import React, { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { generateQrMatrix } from '../lib/qrMatrix';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  fgColor?: string;
  bgColor?: string;
  quietZone?: number;
}

export function QrCodeSvg({
  value,
  size = 156,
  fgColor = '#041E16',
  bgColor = '#FAF7F0',
  quietZone = 2,
}: QrCodeSvgProps) {
  const { viewSize, pathD } = useMemo(() => {
    const matrix = generateQrMatrix(value || 'https://wahywanamaa.com');
    const count = matrix.length;
    const total = count + quietZone * 2;
    const parts: string[] = [];
    for (let r = 0; r < count; r += 1) {
      for (let c = 0; c < count; c += 1) {
        if (matrix[r][c]) {
          const x = c + quietZone;
          const y = r + quietZone;
          parts.push(`M${x} ${y}h1v1h-1z`);
        }
      }
    }
    return { viewSize: total, pathD: parts.join('') };
  }, [quietZone, value]);

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${viewSize} ${viewSize}`}>
      <Rect x={0} y={0} width={viewSize} height={viewSize} fill={bgColor} />
      <Path d={pathD} fill={fgColor} />
    </Svg>
  );
}
