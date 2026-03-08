import { RestClientV5 } from 'bybit-api';

const client = new RestClientV5({
  key: process.env.BYBIT_API_KEY,
  secret: process.env.BYBIT_API_SECRET,
  testnet: process.env.BYBIT_TESTNET === 'true',
});

async function main() {
  const symbol = 'BTCUSDT';
  
  try {
    const spot = await client.getKline({ category: 'spot', symbol, interval: '15', limit: 200 });
    console.log('Spot Kline for', symbol, ':', spot.retMsg || spot.retCode);
  } catch (e) {
    console.error('Spot Error:', e.message);
  }

  try {
    const linear = await client.getKline({ category: 'linear', symbol, interval: '15', limit: 200 });
    console.log('Linear Kline for', symbol, ':', linear.retMsg || linear.retCode);
  } catch (e) {
    console.error('Linear Error:', e.message);
  }
}

main().catch(console.error);
