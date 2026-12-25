import { Share } from 'react-native';

export async function shareQuoteText(text: string, title?: string): Promise<string> {
  const result = await Share.share({ message: text, title });
  return result.action === Share.sharedAction ? 'Shared' : 'Closed';
}
