import { evolu } from "@/evolu-db";
import {
	type TPopulatedEntry,
	type TRecurringConfigRow,
	deleteEntry,
	editEntry,
	generateOccurrences,
	populateEntries,
	splitInterval,
	sum,
} from "@/evolu-queries";
import dayjs from "dayjs";
import { afterEach, describe, expect, test, vi } from "vitest";

test("adds 1 + 2 to equal 3", () => {
	expect(sum(1, 2)).toBe(3);
});

const makeConfig = (every: number, interval: number) =>
	({
		recurringConfigId: "recurring-1",
		frequency: "month",
		interval,
		every,
		startDate: "2026-01-15T12:00:00.000Z",
		endDate: null,
		exclusions: [],
		entry: { entryId: "entry-1", name: "Rent", type: "expense", amount: "100.00000000", currencyCode: "TRY" },
	}) as unknown as TRecurringConfigRow;

const months = (config: TRecurringConfigRow) =>
	generateOccurrences(config, []).map((o) => dayjs(o.date).format("YYYY-MM"));

const occurrence = (config: TRecurringConfigRow, index: number) =>
	populateEntries([], [config]).find((e) => e.index === index) as TPopulatedEntry;

const mockEvolu = () => {
	const update = vi.spyOn(evolu, "update").mockImplementation((() => ({ id: "updated" })) as never);
	const create = vi.spyOn(evolu, "create").mockImplementation((() => ({ id: "created" })) as never);
	// an unrelated earlier exclusion, so that editEntry takes the "split the series" path
	vi.spyOn(evolu, "loadQuery").mockResolvedValue({
		rows: [{ exclusionId: "exclusion-1", date: "2026-01-15T12:00:00.000Z" }],
	} as never);
	const valuesFor = (mock: { mock: { calls: unknown[][] } }) =>
		mock.mock.calls.find(([table]) => table === "recurringConfig")?.[1] as Partial<TRecurringConfigRow> & {
			isDeleted?: boolean;
		};
	return { updated: () => valuesFor(update), created: () => valuesFor(create) };
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("splitInterval", () => {
	test("counts in frequency units, not in occurrences", () => {
		expect(splitInterval({ interval: 12, every: 1 }, 4)).toEqual({ before: 3, after: 9 });
		expect(splitInterval({ interval: 12, every: 3 }, 3)).toEqual({ before: 6, after: 6 });
	});

	test("keeps an infinite series infinite", () => {
		expect(splitInterval({ interval: 0, every: 6 }, 3)).toEqual({ before: 12, after: 0 });
	});
});

describe("changing this and the following occurrences", () => {
	test.each([
		["monthly", 1, 12, ["2026-01", "2026-02"]],
		["every 3 months", 3, 12, ["2026-01", "2026-04"]],
		["every 6 months, infinite", 6, 0, ["2026-01", "2026-07"]],
	])("deleting from the 3rd occurrence keeps the first two (%s)", async (_, every, interval, expected) => {
		const { updated } = mockEvolu();
		const config = makeConfig(every, interval);

		await deleteEntry(occurrence(config, 3), true);

		expect(updated().isDeleted).toBe(false);
		expect(months({ ...config, ...updated() } as TRecurringConfigRow)).toEqual(expected);
	});

	test("deleting from the 1st occurrence removes the series", async () => {
		const { updated } = mockEvolu();

		await deleteEntry(occurrence(makeConfig(3, 12), 1), true);

		expect(updated().isDeleted).toBe(true);
	});

	test("editing from the 3rd occurrence neither loses nor adds occurrences", async () => {
		const { updated, created } = mockEvolu();
		const config = makeConfig(3, 12);

		await editEntry(occurrence(config, 3), "New rent", "150", null, null, () => {}, true);

		const before = months({ ...config, ...updated() } as TRecurringConfigRow);
		const after = months({ ...config, ...created() } as TRecurringConfigRow);
		expect(before).toEqual(["2026-01", "2026-04"]);
		expect(after).toEqual(["2026-07", "2026-10"]);
		expect([...before, ...after]).toEqual(months(config));
	});
});
