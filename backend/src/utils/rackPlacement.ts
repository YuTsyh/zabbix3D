import type { Prisma } from '../generated/prisma/client.js';

export class RackPlacementError extends Error {
  readonly statusCode = 400;
}

export interface PlacementDevice {
  id?: string;
  name: string;
  uPosition: number;
  heightU: number;
}

export function validateRackPlacement(
  rackName: string,
  rackHeightU: number,
  devices: ReadonlyArray<PlacementDevice>,
): void {
  if (!Number.isSafeInteger(rackHeightU) || rackHeightU < 1) {
    throw new RackPlacementError(`invalid heightU for rack '${rackName}'`);
  }

  const placed = devices
    .map((device) => ({
      ...device,
      end: device.uPosition - 1 + device.heightU,
    }))
    .sort((a, b) => a.uPosition - b.uPosition);

  for (const device of placed) {
    if (!Number.isSafeInteger(device.uPosition) || !Number.isSafeInteger(device.heightU) || device.heightU < 1 || device.uPosition < 1 || device.end > rackHeightU) {
      throw new RackPlacementError(
        `device '${device.name}' is out of bounds for rack '${rackName}'`,
      );
    }
  }

  for (let index = 1; index < placed.length; index++) {
    const previous = placed[index - 1];
    const current = placed[index];
    if (current.uPosition <= previous.end) {
      throw new RackPlacementError(
        `device '${current.name}' overlaps '${previous.name}' in rack '${rackName}'`,
      );
    }
  }
}

// Validate the final snapshot before committing a move, resize or bulk import.
export async function validateStoredRacks(tx: Prisma.TransactionClient, where: Prisma.RackWhereInput) {
  const racks = await tx.rack.findMany({
    where,
    select: {
      name: true,
      heightU: true,
      devices: { select: { name: true, uPosition: true, assetModel: { select: { heightU: true } } } },
    },
  });
  for (const rack of racks) {
    validateRackPlacement(rack.name, rack.heightU, rack.devices.map(device => ({
      name: device.name,
      uPosition: device.uPosition ?? 0,
      heightU: device.assetModel.heightU,
    })));
  }
}
