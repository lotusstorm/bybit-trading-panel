import { RestClientV5 } from 'bybit-api';
import dotenv from 'dotenv';
dotenv.config();

const client = new RestClientV5({
  key: process.env.BYBIT_API_KEY,
  secret: process.env.BYBIT_API_SECRET,
  testnet: process.env.BYBIT_TESTNET === 'true',
});

async function main() {
  const linear = await client.getInstrumentsInfo({ category: 'linear', symbol: 'SOLUSDT' });
  console.log('Linear:', JSON.stringify(linear, null, 2));

  const spot = await client.getInstrumentsInfo({ category: 'spot', symbol: 'SOLUSDT' });
  console.log('Spot:', JSON.stringify(spot, null, 2));
}

main().catch(console.error);
