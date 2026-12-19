package main

import (
	"math"
	"path/filepath"
	"strings"
	"unicode"
)

var buildingContextKeywords = []string{
	// Polish architectural / interior / MEP / renovation terms
	"ścian", "scian", "podłog", "podlog", "posadzk", "sufit", "strop", "dach",
	"okn", "drzwi", "balkon", "taras", "loggi", "łazien", "lazien", "kuchn",
	"pokój", "pokoj", "salon", "sypialn", "korytarz", "przedpok", "wnęk", "wnek",
	"szaf", "garderob", "zabudow", "regał", "regal", "półk", "polk", "mebl",
	"łóżk", "lozk", "kanap", "sofa", "fotel", "biurk", "stół", "stol", "blat",
	"krzes", "lustr", "lamp", "oświetl", "oswietl", "żyrandol", "kinkiet",
	"gniazd", "włącznik", "instalac", "prąd", "elektry", "kabel", "rur", "wod",
	"kanaliz", "zlew", "umywalk", "toalet", "wc", " sedes", "prysznic", "wann",
	"bateri", "kran", "płytk", "plytk", "kafel", "gres", "terakot", "panel",
	"parkiet", "listw", "dywan", "zasłon", "zaslon", "rolet", "karnisz",
	"malow", "farb", "grunt", "tynk", "gładź", "gladz", "szpachl", "tapet",
	"pęk", "pek", "rys", "szczelin", "wilgo", "pleś", "ples", "grzyb", "zaciek",
	"uszkodz", "usterk", "ubytek", "odprysk", "rdz", "koroz",
	"remont", "napraw", "wymian", "renowac", "moderniz", "adaptac", "wykończ",
	"wykoncz", "demontaż", "demontaz", "rozbiór", "rozbior", "montaż", "montaz",
	"izolac", "ociepl", "hydroizol", "akusty", "wentylac", "klimatyz", "grzejnik",
	"kaloryfer", "ogrzew", "schod", "balustrad", "elewac", "fasad", "garaż",
	"piwnic", "poddasz", "strych", "fundament", "belk", "słup", "slup", "nadproż",
	"budyn", "mieszk", "lokal", "wnętrz", "wnetrz", "stref", "metraż", "wymiar",
	// English architectural / interior / MEP / renovation terms
	"wall", "floor", "ceiling", "slab", "roof", "window", "door", "balcon",
	"terrace", "bath", "kitchen", "room", "bedroom", "living", "hall", "corridor",
	"niche", "alcove", "closet", "wardrobe", "cabinet", "cupboard", "shelf",
	"shelving", "furniture", "fit-out", "fitout", "joinery", "millwork",
	"bed", "sofa", "couch", "armchair", "desk", "table", "counter", "worktop",
	"chair", "mirror", "lamp", "light", "fixture", "outlet", "switch", "wiring",
	"electr", "plumb", "pipe", "drain", "sink", "basin", "vanity", "toilet",
	"shower", "tub", "faucet", "tile", "grout", "parquet", "laminate", "skirting",
	"carpet", "curtain", "blind", "paint", "primer", "plaster", "drywall", "gypsum",
	"crack", "fissure", "moist", "damp", "mold", "mildew", "stain", "leak",
	"damage", "defect", "spall", "rust", "corros", "renovat", "refurb", "remodel",
	"repair", "replace", "restore", "install", "demol", "strip", "insulat",
	"waterproof", "hvac", "vent", "radiator", "heating", "stair", "railing",
	"facade", "exterior", "interior", "garage", "basement", "attic", "beam",
	"column", "pillar", "lintel", "building", "apartment", "flat", "zone",
}

var offTopicBlockKeywords = []string{
	// Food / cooking / groceries
	"przepis na", "pierog", "obiad", "śniadan", "kolacj", "ciasto", "placek",
	"zupa", "kotlet", "sałatk", "gotowan", "pieczen", "smaż", "makaron",
	"banan", "banana", "jabłk", "apple", "pomarańcz", "orange", "truskawk",
	"pizza", "burger", "kebab", "sushi", "frytk", "czekolad", "recipe",
	"cooking", "baking", "grocer", "fruit", "vegetable",
	// Creative writing / jokes / entertainment / astrology
	"wiersz", "poem", "poetry", "haiku", "bajk", "baśń", "opowiadan",
	"żart", "zart", "dowcip", "kawał", "joke", "funny story", "piosenk",
	"lyrics", "horoskop", "horoscope", "astrolog", "tarot",
	// Finance / crypto / politics / sports / video games
	"bitcoin", "ethereum", "krypto", "crypto", "giełd", "forex", "akcje spół",
	"wybory", "polityk", "prezydent", "parlament", "sejm", "election",
	"piłka nożna", "pilka nozna", "liga mistrzów", "world cup", "fortnite",
	"minecraft", "valorant", "league of legends", "elden ring",
	// Homework / unrelated coding / math
	"fizzbuzz", "leetcode", "sortowanie bąbelkowe", "bubble sort",
	"równanie kwadratowe", "całka oznaczona", "wypracowanie", "rozprawk",
	// Animals / pets / vehicles / people
	"chomik", "papug", "królik", "piesek", "kotek", "puppy", "kitten",
	"samochód", "samochod", "motocykl", "ciągnik", "statek kosmiczny",
	"selfie",
}

var nonBuildingVisionLabels = []string{
	"banana", "bananas", "banan", "banany", "apple", "jabłko", "orange", "fruit", "owoc", "owoce",
	"food", "jedzenie", "pizza", "burger", "cake", "ciasto", "sandwich", "bottle", "cup", "mug",
	"person", "people", "human", "man", "woman", "face", "hand", "człowiek", "osoba", "twarz",
	"cat", "dog", "bird", "horse", "animal", "kot", "pies", "zwierzę",
	"car", "truck", "bus", "bicycle", "motorcycle", "samochód", "auto", "rower",
	"laptop", "phone", "smartphone", "keyboard", "mouse", "telefon",
}

var noiseExactTokens = map[string]bool{
	"hmmm": true, "hmm": true, "hm": true, "uhh": true, "idk": true,
	"xd": true, "xdd": true, "lol": true, "lmao": true, "wtf": true,
	"test": true, "testing": true, "asdf": true, "qwerty": true,
	"nic": true, "brak": true, "none": true, "null": true, "todo": true,
	"blabla": true, "dupa": true, "elo": true, "hej": true, "hello": true,
}

func isNoiseOrGibberish(text string) bool {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return true
	}

	var letters []rune
	for _, r := range trimmed {
		if unicode.IsLetter(r) {
			letters = append(letters, unicode.ToLower(r))
		}
	}
	if len(letters) < 2 {
		return true
	}

	onlyLetters := string(letters)
	if noiseExactTokens[onlyLetters] {
		return true
	}

	// Check if string is just repeated 1-2 characters like "aaaaaa" or "hmmmmmm"
	uniqueRunes := map[rune]bool{}
	for _, r := range letters {
		uniqueRunes[r] = true
	}
	if len(uniqueRunes) == 1 {
		return true
	}
	if len(uniqueRunes) == 2 && (strings.HasPrefix(onlyLetters, "hm") || strings.HasPrefix(onlyLetters, "xd")) {
		return true
	}
	return false
}

func hasBuildingContext(low string) bool {
	return containsAnyWord(low, buildingContextKeywords...)
}

func hasOffTopicKeyword(low string) bool {
	return containsAnyWord(low, offTopicBlockKeywords...)
}

// ValidateBuildingPrompt checks whether a user-entered prompt/goal belongs to the
// building inspection, interior fit-out, or renovation domain. Empty input is allowed.
func ValidateBuildingPrompt(text string, isPl bool) (bool, string) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return true, ""
	}
	if isNoiseOrGibberish(trimmed) {
		if isPl {
			return false, "Wpisany tekst nie zawiera konkretnego celu budowlanego ani remontowego."
		}
		return false, "Input does not contain a meaningful building or renovation goal."
	}

	low := strings.ToLower(trimmed)
	if hasOffTopicKeyword(low) && !hasBuildingContext(low) {
		if isPl {
			return false, "Zapytanie wykracza poza zakres budownictwa, wnętrz i remontów — zostało zablokowane."
		}
		return false, "Query is outside the building, interior, and renovation domain — blocked."
	}
	return true, ""
}

// IsBuildingRelevantPinText returns false when a 3D pin note is placeholder noise
// (e.g. "Hmmm???") or off-topic content unrelated to buildings/interiors.
func IsBuildingRelevantPinText(title string, details string) bool {
	combined := strings.TrimSpace(title + " " + details)
	if isNoiseOrGibberish(combined) {
		return false
	}
	low := strings.ToLower(combined)
	if hasBuildingContext(low) {
		return true
	}
	if hasOffTopicKeyword(low) {
		return false
	}
	for _, bad := range nonBuildingVisionLabels {
		if low == bad || strings.HasPrefix(low, bad+" ") || strings.HasSuffix(low, " "+bad) {
			return false
		}
	}
	return true
}

// FilterBuildingPins separates valid building/renovation pins from noise or off-topic pins.
func FilterBuildingPins(pins []PlannerPin) (valid []PlannerPin, ignoredIDs []int) {
	valid = make([]PlannerPin, 0, len(pins))
	for _, p := range pins {
		if IsBuildingRelevantPinText(p.Text, p.Details) {
			valid = append(valid, p)
		} else {
			ignoredIDs = append(ignoredIDs, p.ID)
		}
	}
	return valid, ignoredIDs
}

// FilterVisionDetectionsByDomain removes non-building VLM detections (food, animals, people, vehicles).
func FilterVisionDetectionsByDomain(dets []VisionDetection) ([]VisionDetection, int) {
	if len(dets) == 0 {
		return dets, 0
	}
	kept := make([]VisionDetection, 0, len(dets))
	dropped := 0
	for _, d := range dets {
		lbl := strings.ToLower(strings.TrimSpace(d.Label))
		if lbl == "" || isNoiseOrGibberish(lbl) {
			dropped++
			continue
		}
		if hasBuildingContext(lbl) {
			kept = append(kept, d)
			continue
		}
		isBad := false
		for _, bad := range nonBuildingVisionLabels {
			if lbl == bad || strings.Contains(lbl, bad) {
				isBad = true
				break
			}
		}
		if isBad || hasOffTopicKeyword(lbl) {
			dropped++
			continue
		}
		kept = append(kept, d)
	}
	return kept, dropped
}

// EvaluateBuildingEnvelopeWarning returns a warning message when the 3D asset dimensions
// or filename indicate a small tabletop prop (e.g. Bananas.usdz) rather than a building/room.
func EvaluateBuildingEnvelopeWarning(floorM2, wallM2 float64, ext *PlanRoomExtents, assetName string, isPl bool) string {
	base := strings.ToLower(strings.TrimSuffix(filepath.Base(assetName), filepath.Ext(assetName)))
	for _, bad := range nonBuildingVisionLabels {
		if base == bad || strings.Contains(base, "banana") || strings.Contains(base, "pizza") {
			if isPl {
				return "Wykryto obiekt spoza domeny budowlanej (" + filepath.Base(assetName) + ") — planowanie remontu dotyczy wyłącznie budynków i pomieszczeń."
			}
			return "Detected a non-building object (" + filepath.Base(assetName) + ") — renovation planning applies only to buildings and rooms."
		}
	}

	if ext != nil {
		spanX := math.Abs(ext.MaxX - ext.MinX)
		spanZ := math.Abs(ext.MaxZ - ext.MinZ)
		maxSpan := math.Max(spanX, spanZ)
		if maxSpan > 0 && maxSpan < 0.85 {
			if isPl {
				return "Model ma wymiary małego przedmiotu (< 0.85 m), a nie pomieszczenia lub budynku."
			}
			return "Model dimensions match a small object (< 0.85 m) rather than a room or building."
		}
	}

	if floorM2 > 0 && floorM2 < 0.75 && wallM2 < 1.0 {
		if isPl {
			return "Powierzchnia modelu (< 0.75 m²) wskazuje na mały obiekt, a nie przestrzeń budowlaną."
		}
		return "Model surface area (< 0.75 m²) indicates a small prop rather than a building space."
	}
	return ""
}
