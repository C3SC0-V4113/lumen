import { Avatar, AvatarFallback } from '@/components/ui/avatar';

/** Initials stand in for the portrait until media serving exists; the name is read elsewhere. */
export function TeamAvatar({ initials }: { initials: string }) {
  return (
    <Avatar variant="portrait" aria-hidden="true" className="aspect-portrait h-auto w-full">
      <AvatarFallback variant="portrait">{initials}</AvatarFallback>
    </Avatar>
  );
}
